// Build small previews of bundled artwork. No uploads or user files are read.
// The chat keeps using the full resolution sources; menus use the previews.
package main

import (
	"fmt"
	"image"
	"image/color"
	"image/jpeg"
	"image/png"
	"os"
	"path/filepath"
)

// Box filter in premultiplied space so the edges of a transparent sticker
// keep their color. Work in integer subpixels for fractional reductions.
func shrink(src image.Image, limit int) image.Image {
	bounds := src.Bounds()
	w, h := bounds.Dx(), bounds.Dy()
	side := max(w, h)
	if side <= limit {
		return src
	}
	dw, dh := max(1, w*limit/side), max(1, h*limit/side)
	dst := image.NewRGBA(image.Rect(0, 0, dw, dh))
	for y := 0; y < dh; y++ {
		top, bottom := y*h, (y+1)*h
		for x := 0; x < dw; x++ {
			left, right := x*w, (x+1)*w
			var red, green, blue, alpha uint64
			for v := top / dh; v*dh < bottom; v++ {
				dy := min(bottom, (v+1)*dh) - max(top, v*dh)
				for u := left / dw; u*dw < right; u++ {
					dx := min(right, (u+1)*dw) - max(left, u*dw)
					weight := uint64(dx * dy)
					r, g, b, a := src.At(bounds.Min.X+u, bounds.Min.Y+v).RGBA()
					red += weight * uint64(r)
					green += weight * uint64(g)
					blue += weight * uint64(b)
					alpha += weight * uint64(a)
				}
			}
			channel := func(value uint64) uint8 {
				divisor := uint64(w*h) * 257
				return uint8((value + divisor/2) / divisor)
			}
			dst.SetRGBA(x, y, color.RGBA{R: channel(red), G: channel(green), B: channel(blue), A: channel(alpha)})
		}
	}
	return dst
}

func writePreview(file string) error {
	in, err := os.Open(file)
	if err != nil {
		return err
	}
	src, kind, err := image.Decode(in)
	in.Close()
	if err != nil {
		return err
	}
	out, err := os.Create(filepath.Join(filepath.Dir(file), "preview-"+filepath.Base(file)))
	if err != nil {
		return err
	}
	switch kind {
	case "jpeg":
		err = jpeg.Encode(out, shrink(src, 420), &jpeg.Options{Quality: 85})
	case "png":
		err = png.Encode(out, shrink(src, 208))
	default:
		err = fmt.Errorf("unexpected preview type %s", kind)
	}
	closeErr := out.Close()
	if err != nil {
		return err
	}
	return closeErr
}

func main() {
	for _, file := range os.Args[1:] {
		if err := writePreview(file); err != nil {
			panic(err)
		}
	}
	fmt.Printf("Built %d gallery previews\n", len(os.Args)-1)
}
