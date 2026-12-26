//go:build darwin && cgo

package main

/*
#cgo LDFLAGS: -framework CoreFoundation -framework CoreGraphics -framework ImageIO
#include <CoreFoundation/CoreFoundation.h>
#include <CoreGraphics/CoreGraphics.h>
#include <ImageIO/ImageIO.h>
#include <stdlib.h>
#include <string.h>

// ImageIO applies the source orientation during the downsample. Only the
// resulting raster goes to the encoder, never the original EXIF dictionary.
static CFDataRef xcnThumbnail(const char *path, int png, int edge) {
    CFURLRef url = CFURLCreateFromFileSystemRepresentation(NULL, (const UInt8 *)path, strlen(path), false);
    if (!url) return NULL;
    CGImageSourceRef source = CGImageSourceCreateWithURL(url, NULL);
    CFRelease(url);
    if (!source) return NULL;
    CFStringRef type = png ? CFSTR("public.png") : CFSTR("public.jpeg");
    CFStringRef actual = CGImageSourceGetType(source);
    if (!actual || !CFEqual(actual, type) || CGImageSourceGetCount(source) != 1) {
        CFRelease(source);
        return NULL;
    }
    CFNumberRef size = CFNumberCreate(NULL, kCFNumberIntType, &edge);
    const void *keys[] = { kCGImageSourceShouldCache, kCGImageSourceCreateThumbnailFromImageAlways,
                           kCGImageSourceCreateThumbnailWithTransform, kCGImageSourceThumbnailMaxPixelSize };
    const void *values[] = { kCFBooleanFalse, kCFBooleanTrue, kCFBooleanTrue, size };
    CFDictionaryRef options = CFDictionaryCreate(NULL, keys, values, 4, NULL, NULL);
    CGImageRef image = CGImageSourceCreateThumbnailAtIndex(source, 0, options);
    CFRelease(options);
    CFRelease(size);
    CFRelease(source);
    if (!image) return NULL;
    CFMutableDataRef data = CFDataCreateMutable(NULL, 0);
    CGImageDestinationRef dest = CGImageDestinationCreateWithData(data, type, 1, NULL);
    bool done = false;
    if (dest) {
        if (png) {
            CGImageDestinationAddImage(dest, image, NULL);
        } else {
            double quality = 0.82;
            CFNumberRef compression = CFNumberCreate(NULL, kCFNumberDoubleType, &quality);
            const void *keys[] = { kCGImageDestinationLossyCompressionQuality };
            const void *values[] = { compression };
            CFDictionaryRef encoding = CFDictionaryCreate(NULL, keys, values, 1, NULL, NULL);
            CGImageDestinationAddImage(dest, image, encoding);
            CFRelease(encoding);
            CFRelease(compression);
        }
        done = CGImageDestinationFinalize(dest);
        CFRelease(dest);
    }
    CGImageRelease(image);
    if (done) return data;
    CFRelease(data);
    return NULL;
}
*/
import "C"
import "unsafe"

func makeThumbnail(path string, png bool, edge int) []byte {
	name := C.CString(path)
	defer C.free(unsafe.Pointer(name))
	var flag C.int
	if png {
		flag = 1
	}
	encoded := C.xcnThumbnail(name, flag, C.int(edge))
	if encoded == 0 {
		return nil
	}
	defer C.CFRelease(C.CFTypeRef(encoded))
	size := C.CFDataGetLength(encoded)
	if size <= 0 || size > 3<<20 {
		return nil
	}
	return C.GoBytes(unsafe.Pointer(C.CFDataGetBytePtr(encoded)), C.int(size))
}
