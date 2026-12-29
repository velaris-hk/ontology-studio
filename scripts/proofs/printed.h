// CPU fallback for upright two-column forms. The reader handles one file per
// process. Reuse the font atlas across PDF pages, never across uploaded files.
#import <CoreText/CoreText.h>

enum { grid = 24, words = grid * grid / 64, side = 80, hanCount = 3755 };
typedef struct { uint8_t *pixels; int width; } Raster;
typedef struct { int left, top, right, bottom; } GlyphBox;
typedef struct { uint64_t bits[words]; int area; float aspect; UniChar code; } Glyph;
// Same letter at different point sizes must not count as competing evidence.
static const int pointSizes[] = {24, 32, 40, 48, 56, 64};
enum { faces = 4, latinFaces = 3, sizeCount = sizeof(pointSizes) / sizeof(*pointSizes) };
static Glyph atlas[faces * hanCount + latinFaces * sizeCount * 94];
static int atlasSize, glyphsRead;

static BOOL ink(Raster image, int x, int y) {
    return image.pixels[y * image.width + x] < 140;
}
static BOOL column(Raster image, GlyphBox r, int x) {
    for (int y = r.top; y < r.bottom; y++) if (ink(image, x, y)) return YES;
    return NO;
}
static BOOL row(Raster image, GlyphBox r, int y) {
    for (int x = r.left; x < r.right; x++) if (ink(image, x, y)) return YES;
    return NO;
}

// Trim the background, preserve aspect ratio, then normalize to a fixed bitmap.
static Glyph sample(Raster image, GlyphBox r) {
    while (r.top < r.bottom && !row(image, r, r.top)) r.top++;
    while (r.top < r.bottom && !row(image, r, r.bottom - 1)) r.bottom--;
    while (r.left < r.right && !column(image, r, r.left)) r.left++;
    while (r.left < r.right && !column(image, r, r.right - 1)) r.right--;
    Glyph g = {0};
    int w = r.right - r.left, h = r.bottom - r.top;
    if (!w || !h) return g;
    g.aspect = (float)w / h;
    for (int i = 0; i < grid * grid; i++) {
        int x = r.left + ((2 * (i % grid) + 1) * w) / (grid * 2);
        int y = r.top + ((2 * (i / grid) + 1) * h) / (grid * 2);
        if (ink(image, x, y)) {
            g.bits[i / 64] |= 1ULL << (i % 64);
            g.area++;
        }
    }
    return g;
}

// GB 2312 level one and printable ASCII. No ledger, field names, or case data.
static void buildAtlas(void) {
    if (atlasSize) return;
    uint8_t pixels[side * side];
    CGColorSpaceRef gray = CGColorSpaceCreateDeviceGray();
    CGContextRef ctx = CGBitmapContextCreate(pixels, side, side, 8, side, gray, (CGBitmapInfo)kCGImageAlphaNone);
    CGColorSpaceRelease(gray);
    requireValid(ctx != NULL);
    CGContextSetGrayFillColor(ctx, 0, 1);
    NSArray *names = @[@"STHeitiSC-Medium", @"STHeitiSC-Light", @"PingFangSC-Regular", @"HiraginoSansGB-W3",
                       @"Menlo-Regular", @"Courier", @"Helvetica"];
    requireValid(names.count == faces + latinFaces);
    for (int index = 0; index < faces + latinFaces * sizeCount; index++) {
        BOOL latin = index >= faces;
        int i = latin ? faces + (index - faces) / sizeCount : index;
        int size = latin ? pointSizes[(index - faces) % sizeCount] : 56;
        CFStringRef name = (__bridge CFStringRef)names[i];
        CTFontRef font = CTFontCreateWithName(name, size, NULL);
        if (!font) continue;
        NSString *actual = CFBridgingRelease(CTFontCopyPostScriptName(font));
        if (![actual isEqual:names[i]]) { CFRelease(font); continue; }
        for (int u = latin ? 33 : 0; u < (latin ? 127 : hanCount); u++) {
            UniChar c = u;
            if (!latin) {
                UInt8 bytes[2] = {0xb0 + u / 94, 0xa1 + u % 94};
                CFStringRef text = CFStringCreateWithBytes(NULL, bytes, 2, kCFStringEncodingGB_18030_2000, false);
                requireValid(text && CFStringGetLength(text) == 1);
                c = CFStringGetCharacterAtIndex(text, 0);
                CFRelease(text);
            }
            CGGlyph shape;
            if (!CTFontGetGlyphsForCharacters(font, &c, &shape, 1)) continue;
            memset(pixels, 255, sizeof(pixels));
            CGPoint pt = {8, 16};
            CTFontDrawGlyphs(font, &shape, &pt, 1, ctx);
            Glyph g = sample((Raster){pixels, side}, (GlyphBox){0, 0, side, side});
            if (!g.area) continue;
            // A baseline and a midline dash only differ in vertical placement.
            g.code = c == '_' ? '-' : c;
            atlas[atlasSize++] = g;
        }
        CFRelease(font);
    }
    CGContextRelease(ctx);
}

// Weight the Dice overlap by aspect similarity. Keep ambiguous glyphs below
// the downstream confidence gate even when there is one plausible candidate.
static UniChar nearest(Glyph query, float *confidence) {
    requireValid(++glyphsRead <= 4096);
    float best = 0, runner = 0;
    UniChar code = 0;
    for (int j = 0; j < atlasSize; j++) {
        const Glyph *g = &atlas[j];
        float ratio = MIN(g->aspect, query.aspect) / MAX(g->aspect, query.aspect);
        if (ratio < 0.70f) continue;
        int overlap = 0;
        for (int i = 0; i < words; i++) overlap += __builtin_popcountll(query.bits[i] & g->bits[i]);
        float score = 2.0f * overlap / (g->area + query.area) * ratio;
        if (g->code == code) best = MAX(score, best);
        else if (score > best) { runner = best; best = score; code = g->code; }
        else if (score > runner) runner = score;
    }
    if (best < 0.70f || best - runner < 0.02f) {
        *confidence = 0;
        return 0;
    }
    *confidence = MIN(*confidence, best);
    return code;
}

static void readRow(Raster image, GlyphBox r, int page, NSMutableArray *lines) {
    int h = r.bottom - r.top;
    NSMutableString *field = [NSMutableString new], *value = [NSMutableString new];
    float fieldConfidence = 1, valueConfidence = 1;
    int previous = -1, gaps = 0;
    int x = r.left;
    while (x < r.right) {
        while (x < r.right && !column(image, r, x)) x++;
        if (x == r.right) break;
        int start = x;
        if (previous >= 0 && start - previous > h) gaps++;
        // Join nearby radicals that fit in one full-width glyph.
        while (x < r.right) {
            while (x < r.right && column(image, r, x)) x++;
            int next = x;
            while (next < r.right && !column(image, r, next)) next++;
            if (next == r.right || next - x > h * 0.14 || next - start > h * 0.70) break;
            int end = next;
            while (end < r.right && column(image, r, end)) end++;
            // Local height keeps slight page skew from joining adjacent digits.
            GlyphBox pair = {start, r.top, end, r.bottom};
            while (pair.top < pair.bottom && !row(image, pair, pair.top)) pair.top++;
            while (pair.top < pair.bottom && !row(image, pair, pair.bottom - 1)) pair.bottom--;
            if (end - start > (pair.bottom - pair.top) * (gaps ? 1.08 : 1.16)) break;
            x = end;
        }
        previous = x;
        if (x - start > 2 * h) return; // Horizontal rule, not a printed glyph.
        requireValid(field.length + value.length < 128);
        UniChar c = nearest(sample(image, (GlyphBox){start, r.top, x, r.bottom}),
                            gaps ? &valueConfidence : &fieldConfidence);
        if (c == '-') {
            int top = r.top;
            while (top < r.bottom && !ink(image, start, top)) top++;
            c = top - r.top > h * 0.8 ? '_' : '-';
        }
        if (c) [(gaps ? value : field) appendFormat:@"%C", c];
    }
    if (!gaps) return;
    // Never expose a guessed value. Preserve a legible label on uncertain
    // rows so a duplicate cannot disappear from the downstream conflict check.
    NSString *review = @"[无法识别，需复核]";
    float confidence = gaps == 1 ? MIN(fieldConfidence, valueConfidence) : 0;
    NSString *text = fieldConfidence ? [NSString stringWithFormat:@"%@  %@", field, confidence ? value : review] : review;
    [lines addObject:@{@"text":text, @"page":@(page), @"confidence":@(confidence)}];
}

static void readPrinted(CGImageRef source, int page, NSMutableArray *lines) {
    int w = (int)CGImageGetWidth(source), h = (int)CGImageGetHeight(source);
    requireValid(w > 0 && h > 0 && w <= 12000 && h <= 12000 && w * h <= 20000000);
    CGColorSpaceRef gray = CGColorSpaceCreateDeviceGray();
    CGContextRef ctx = CGBitmapContextCreate(NULL, w, h, 8, w, gray, (CGBitmapInfo)kCGImageAlphaNone);
    CGColorSpaceRelease(gray);
    requireValid(ctx != NULL);
    CGContextSetGrayFillColor(ctx, 1, 1);
    CGContextFillRect(ctx, CGRectMake(0, 0, w, h));
    CGContextDrawImage(ctx, CGRectMake(0, 0, w, h), source);
    Raster image = {CGBitmapContextGetData(ctx), w};
    GlyphBox full = {0, 0, w, h};
    buildAtlas();
    NSUInteger first = lines.count;
    for (int y = 0; y < h;) {
        while (y < h && !row(image, full, y)) y++;
        int start = y;
        while (y < h && row(image, full, y)) y++;
        if (y - start >= 14) readRow(image, (GlyphBox){0, start, w, y}, page, lines);
    }
    CGContextRelease(ctx);
    for (NSUInteger i = first; i < lines.count; i++)
        if ([lines[i][@"confidence"] floatValue] > 0) return;
    requireValid(NO);
}
