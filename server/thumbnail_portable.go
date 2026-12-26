//go:build !linux && (!darwin || !cgo)

package main

// A development server without ImageIO still serves the regular preview.
func makeThumbnail(path string, png bool, edge int) []byte { return nil }
