package main

import (
	"context"
	"image"
	_ "image/jpeg"
	_ "image/png"
	"io"
	"os"
	"sync"
	"time"
)

const (
	thumbnailEdge    = 880
	thumbnailMemory  = 16 << 20
	thumbnailEntries = 128
)

// Cache only encoded previews. Files are immutable under a given id.
// Authorization is checked by the caller on every request, including hits.
type thumbnailKey struct {
	id       string
	size     int64
	modified time.Time
}
type thumbnailEntry struct {
	done chan struct{}
	data []byte
}
type thumbnailPool struct {
	mu      sync.Mutex
	workers chan struct{}
	items   map[thumbnailKey]*thumbnailEntry
	order   []thumbnailKey
	bytes   int
}

func (p *thumbnailPool) get(ctx context.Context, id, path, typ string) []byte {
	if typ != "image/jpeg" && typ != "image/png" {
		return nil
	}
	meta, err := os.Lstat(path)
	if err != nil || !meta.Mode().IsRegular() || meta.Size() < 80<<10 || meta.Size() > limit {
		return nil
	}
	key := thumbnailKey{id, meta.Size(), meta.ModTime()}
	p.mu.Lock()
	if p.items == nil {
		p.workers = make(chan struct{}, 2)
		p.items = make(map[thumbnailKey]*thumbnailEntry)
	}
	if entry := p.items[key]; entry != nil {
		p.mu.Unlock()
		select {
		case <-ctx.Done():
			return nil
		case <-entry.done:
			return entry.data
		}
	}
	entry := &thumbnailEntry{done: make(chan struct{})}
	p.items[key] = entry
	p.mu.Unlock()

	select {
	case <-ctx.Done():
		p.mu.Lock()
		delete(p.items, key)
		close(entry.done)
		p.mu.Unlock()
		return nil
	case p.workers <- struct{}{}:
	}
	data := buildThumbnail(path, typ, key.size)
	<-p.workers
	p.mu.Lock()
	entry.data = data
	close(entry.done)
	p.order = append(p.order, key)
	p.bytes += len(data)
	for len(p.order) > thumbnailEntries || p.bytes > thumbnailMemory {
		oldest := p.order[0]
		p.order = p.order[1:]
		p.bytes -= len(p.items[oldest].data)
		delete(p.items, oldest)
	}
	p.mu.Unlock()
	return data
}

func buildThumbnail(path, typ string, size int64) []byte {
	f, err := os.Open(path)
	if err != nil {
		return nil
	}
	cfg, format, err := image.DecodeConfig(io.LimitReader(f, 1<<20))
	f.Close()
	if err != nil || "image/"+format != typ || cfg.Width <= 0 || cfg.Height <= 0 ||
		max(cfg.Width, cfg.Height) <= thumbnailEdge || max(cfg.Width, cfg.Height) > 32768 ||
		int64(cfg.Width)*int64(cfg.Height) > 52_000_000 {
		return nil
	}
	data := makeThumbnail(path, format == "png", thumbnailEdge)
	if int64(len(data)) >= size {
		return nil
	}
	return data
}
