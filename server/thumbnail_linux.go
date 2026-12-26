//go:build linux

package main

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"time"
)

// Keep decoders outside of the Go server. Only server-generated paths reach
// the command. A slow/unsupported input simply falls back to the original.
var imageDecoder = make(chan struct{}, 1)

func decodeImage(ctx context.Context, source, dest string, edge int, png bool) bool {
	select {
	case imageDecoder <- struct{}{}:
	case <-ctx.Done():
		return false
	}
	defer func() { <-imageDecoder }()
	opts := "[Q=83,strip]"
	if png {
		opts = "[strip]"
	}
	cmd := exec.CommandContext(ctx, "/usr/bin/prlimit", "--cpu=7", "--as=536870912", "--fsize=16777216", "--", "/usr/bin/vipsthumbnail", source, "--size="+strconv.Itoa(edge), "--output="+dest+opts)
	cmd.Env = []string{"PATH=/usr/bin:/bin", "VIPS_CONCURRENCY=1", "MALLOC_ARENA_MAX=2", "HOME=/nonexistent"}
	if cmd.Run() != nil {
		_ = os.Remove(dest)
		return false
	}
	return true
}
func makeThumbnail(path string, png bool, edge int) []byte {
	ctx, cancel := context.WithTimeout(context.Background(), 7*time.Second)
	defer cancel()
	dir, e := os.MkdirTemp("", "small-")
	if e != nil {
		return nil
	}
	defer os.RemoveAll(dir)
	ext := "jpg"
	if png {
		ext = "png"
	}
	dest := filepath.Join(dir, "preview."+ext)
	if !decodeImage(ctx, path, dest, edge, png) {
		return nil
	}
	data, _ := os.ReadFile(dest)
	return data
}
func convertHEIC(ctx context.Context, path string) {
	decodeImage(ctx, path, path+".jpg", 1600, false)
}
