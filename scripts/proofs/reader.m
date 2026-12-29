// Read only stdin. Keep originals in the application, never pass paths to a renderer.
#import <Foundation/Foundation.h>
#import <Vision/Vision.h>
#import <PDFKit/PDFKit.h>
#import <ImageIO/ImageIO.h>

static void requireValid(BOOL ok) { if (!ok) exit(1); }
#import "printed.h"
typedef VNRecognizedTextObservation Box;
static void recognize(CGImageRef image, int page, CGImagePropertyOrientation orientation, NSMutableArray *lines) {
    requireValid(image != NULL);
    VNRecognizeTextRequest *req = [VNRecognizeTextRequest new];
    req.recognitionLevel = VNRequestTextRecognitionLevelAccurate;
    req.recognitionLanguages = @[@"zh-Hans", @"en-US"];
    req.usesLanguageCorrection = NO;
    VNImageRequestHandler *handler = [[VNImageRequestHandler alloc] initWithCGImage:image orientation:orientation options:@{}];
    if (![handler performRequests:@[req] error:NULL]) {
        requireValid(orientation == kCGImagePropertyOrientationUp);
        readPrinted(image, page, lines);
        return;
    }
    NSArray *boxes = [req.results sortedArrayUsingComparator:^NSComparisonResult(Box *a, Box *b){
        return [@(CGRectGetMidY(b.boundingBox)) compare:@(CGRectGetMidY(a.boundingBox))];
    }];
    NSMutableArray<NSMutableArray<Box *> *> *rows = [NSMutableArray array];
    for (Box *box in boxes) {
        CGRect anchor = rows.lastObject.firstObject.boundingBox;
        CGRect rect = box.boundingBox;
        if (!rows.count || fabs(CGRectGetMidY(anchor)-CGRectGetMidY(rect)) >= 0.46 * MAX(anchor.size.height,rect.size.height))
            [rows addObject:[NSMutableArray array]];
        [rows.lastObject addObject:box];
    }
    for (NSMutableArray *row in rows) {
        [row sortUsingComparator:^NSComparisonResult(Box *a, Box *b) {
            return [@(a.boundingBox.origin.x) compare:@(b.boundingBox.origin.x)];
        }];
        NSMutableArray *parts=[NSMutableArray array];
        float confidence=1;
        for (Box *box in row) {
            VNRecognizedText *top=[box topCandidates:1].firstObject;
            if (!top) continue;
            confidence=MIN(confidence,top.confidence);
            [parts addObject:top.string];
        }
        [lines addObject:@{@"text":[parts componentsJoinedByString:@"  "], @"page":@(page),@"confidence":@(confidence)}];
    }
}

int main(int argc, const char *argv[]) {
    @autoreleasepool {
        requireValid(argc==2 || argc==3);
        NSData *data = [[NSFileHandle fileHandleWithStandardInput] readDataToEndOfFile];
        NSMutableArray *lines=[NSMutableArray array];
        if (!strcmp(argv[1],"pdf")) {
            PDFDocument *doc=[[PDFDocument alloc] initWithData:data];
            requireValid(!doc.isEncrypted && doc.pageCount && doc.pageCount<=6);
            if (argc==3) {
                int index=atoi(argv[2])-1;
                requireValid(index>=0 && (NSUInteger)index<doc.pageCount);
                PDFPage *page=[doc pageAtIndex:index];
                CGSize b=[page boundsForBox:kPDFDisplayBoxMediaBox].size;
                requireValid(MIN(b.width,b.height)>0 && MAX(b.width,b.height)<12000);
                CGFloat scale=1500/MAX(b.width,b.height);
                NSImage *img=[page thumbnailOfSize:NSMakeSize(b.width*scale,b.height*scale) forBox:kPDFDisplayBoxMediaBox];
                CGImageRef cg=[img CGImageForProposedRect:NULL context:nil hints:nil];
                requireValid(cg!=NULL);
                NSBitmapImageRep *bitmap=[[NSBitmapImageRep alloc] initWithCGImage:cg];
                NSData *png=[bitmap representationUsingType:NSBitmapImageFileTypePNG properties:@{}];
                requireValid(png.length>0);
                [[NSFileHandle fileHandleWithStandardOutput] writeData:png];
                return 0;
            }
            for (NSUInteger i=0; i<doc.pageCount; i++) @autoreleasepool {
                PDFPage *p=[doc pageAtIndex:i];
                CGSize b=[p boundsForBox:kPDFDisplayBoxMediaBox].size;
                requireValid(b.width>0 && b.height>0 && MAX(b.width,b.height)<12000);
                NSString *text=p.string;
                if (text.length >= 36) {
                    for (NSString *line in [text componentsSeparatedByCharactersInSet:NSCharacterSet.newlineCharacterSet])
                        if(line.length) [lines addObject:@{@"page":@(i+1),@"text":line,@"confidence":@1}];
                } else {
                    CGFloat scale=2200/MAX(b.width,b.height);
                    NSImage *img=[p thumbnailOfSize:NSMakeSize(b.width*scale,b.height*scale) forBox:kPDFDisplayBoxMediaBox];
                    recognize([img CGImageForProposedRect:NULL context:nil hints:nil],i+1,kCGImagePropertyOrientationUp,lines);
                }
            }
        } else {
            CGImageSourceRef src=CGImageSourceCreateWithData((__bridge CFDataRef)data,NULL);
            requireValid(src && CGImageSourceGetCount(src)==1);
            NSDictionary *props=CFBridgingRelease(CGImageSourceCopyPropertiesAtIndex(src,0,NULL));
            double w=[props[(__bridge NSString *)kCGImagePropertyPixelWidth] doubleValue];
            double h=[props[(__bridge NSString *)kCGImagePropertyPixelHeight] doubleValue];
            requireValid(MIN(w,h)>0 && MAX(w,h)<=12000 && w*h<=20000000);
            unsigned int orientation=[props[(__bridge NSString *)kCGImagePropertyOrientation] unsignedIntValue];
            CGImageRef image=CGImageSourceCreateImageAtIndex(src,0,NULL);
            recognize(image,1,orientation ?: kCGImagePropertyOrientationUp,lines);
            CGImageRelease(image);
            CFRelease(src);
        }
        NSData *out=[NSJSONSerialization dataWithJSONObject:lines options:0 error:NULL];
        [[NSFileHandle fileHandleWithStandardOutput] writeData:out];
    }
    return 0;
}
