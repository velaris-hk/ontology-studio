// Exercise the CPU reader even on a host with functional Vision.
#import <Foundation/Foundation.h>
#import <CoreGraphics/CoreGraphics.h>
#import <assert.h>
static void requireValid(BOOL ok) {
    if (!ok) [NSException raise:@"RejectedPage" format:@"No usable printed row"];
}
#import "../scripts/proofs/printed.h"

static void printText(CGContextRef ctx, NSString *text, CFStringRef name, CGFloat x, CGFloat size) {
    CTFontRef font = CTFontCreateWithName(name, size, NULL);
    for (NSUInteger i = 0; i < text.length; i++) {
        UniChar c = [text characterAtIndex:i];
        CGGlyph glyph;
        assert(CTFontGetGlyphsForCharacters(font, &c, &glyph, 1));
        CGPoint pt = {x, 40};
        CTFontDrawGlyphs(font, &glyph, &pt, 1, ctx);
        CGSize advance;
        CTFontGetAdvancesForGlyphs(font, kCTFontOrientationHorizontal, &glyph, &advance, 1);
        x += round(advance.width);
    }
    CFRelease(font);
}

int main(void) {
    @autoreleasepool {
        CGColorSpaceRef gray = CGColorSpaceCreateDeviceGray();
        CGContextRef ctx = CGBitmapContextCreate(NULL, 1000, 128, 8, 1000, gray, (CGBitmapInfo)kCGImageAlphaNone);
        CGColorSpaceRelease(gray);
        NSMutableArray *lines = [NSMutableArray new];
        for (NSString *value in @[@"6189", @"9816"]) {
            CGContextSetGrayFillColor(ctx, 1, 1);
            CGContextFillRect(ctx, CGRectMake(0, 0, 1000, 128));
            CGContextSetGrayFillColor(ctx, 0, 1);
            printText(ctx, @"合同编号", CFSTR("STHeitiSC-Medium"), 50, 56);
            printText(ctx, value, CFSTR("Menlo-Regular"), 520, 64);
            CGImageRef image = CGBitmapContextCreateImage(ctx);
            int page = (int)lines.count + 1;
            readPrinted(image, page, lines);
            CGImageRelease(image);
            assert(lines.count == (NSUInteger)page);
            assert([lines.lastObject[@"page"] intValue] == page);
            assert([lines.lastObject[@"confidence"] floatValue] >= 0.5);
            assert([lines.lastObject[@"text"] isEqual:[@"合同编号  " stringByAppendingString:value]]);
        }
        // Deliberately ambiguous cells stay visible as conflicts, not guesses.
        uint8_t pixels[1000 * 128];
        memcpy(pixels, CGBitmapContextGetData(ctx), sizeof(pixels));
        for (int y = 35; y < 80; y++)
            for (int x = 520; x < 565; x++) pixels[y * 1000 + x] = (x + y) % 2 ? 255 : 0;
        Raster raster = {pixels, 1000};
        GlyphBox testRow = {0, 0, 1000, 128};
        while (testRow.top < testRow.bottom && !row(raster, testRow, testRow.top)) testRow.top++;
        while (testRow.top < testRow.bottom && !row(raster, testRow, testRow.bottom - 1)) testRow.bottom--;
        readRow(raster, testRow, 3, lines);
        assert([lines.lastObject[@"confidence"] floatValue] == 0);
        assert([lines.lastObject[@"text"] isEqual:@"合同编号  [无法识别，需复核]"]);
        CGContextSetGrayFillColor(ctx, 1, 1);
        CGContextFillRect(ctx, CGRectMake(0, 0, 1000, 128));
        CGImageRef blank = CGBitmapContextCreateImage(ctx);
        @try {
            readPrinted(blank, 4, lines);
            assert(0 && "Empty pages must not inherit a previous page's data");
        } @catch (NSException *error) {
            assert([error.name isEqual:@"RejectedPage"]);
        }
        CGImageRelease(blank);
        // A different typeface and slight skew must not merge neighboring digits.
        CGContextSetGrayFillColor(ctx, 0, 1);
        CGContextRotateCTM(ctx, M_PI / 180);
        printText(ctx, @"订单行号", CFSTR("PingFangSC-Regular"), 50, 56);
        printText(ctx, @"7658", CFSTR("Helvetica"), 520, 56);
        CGImageRef rotated = CGBitmapContextCreateImage(ctx);
        readPrinted(rotated, 5, lines);
        CGImageRelease(rotated);
        assert([lines.lastObject[@"text"] isEqual:@"订单行号  7658"]);
        assert([lines.lastObject[@"confidence"] floatValue] >= 0.5);
        CGContextRelease(ctx);
    }
    return 0;
}
