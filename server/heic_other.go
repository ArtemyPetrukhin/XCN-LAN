//go:build !linux

package main

import (
	"context"
	"os/exec"
)

func convertHEIC(ctx context.Context, path string) {
	_ = exec.CommandContext(ctx, "/usr/bin/sips", "-s", "format", "jpeg", "-Z", "1600", path, "--out", path+".jpg").Run()
}
