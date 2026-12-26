package main

import (
	"crypto/sha256"
	"fmt"
	"io"
	"io/fs"
	"mime"
	"net/http"
	"path"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"
)

// Only versioned Vite bundles can be reused across visits without checking
// the host. The index must always be fetched to discover a new release.
var versionedBundle = regexp.MustCompile("^assets/[A-Za-z0-9_.-]+-[A-Za-z0-9_-]{8,}\\.(js|css)$")
var imageFile = regexp.MustCompile("^[A-Za-z0-9_.-]+\\.(svg|ico|png|jpg|webp)$")
var assetTags sync.Map // bounded by the set of files embedded at build time

type representation struct {
	name, suffix string
}

var variants = []representation{{"br", ".br"}, {"gzip", ".gz"}, {"identity", ""}}

// Prefer Brotli on equal weights. If identity wasn't explicitly weighted it
// remains an acceptable fallback unless the client ruled it out via "*;q=0".
func assetEncoding(r *http.Request, file string) (representation, bool) {
	weights := make(map[string]float64)
	for _, line := range r.Header.Values("Accept-Encoding") {
		for _, part := range strings.Split(line, ",") {
			name, params, hasParams := strings.Cut(part, ";")
			name = strings.ToLower(strings.TrimSpace(name))
			weight := 1.0
			if hasParams {
				key, value, ok := strings.Cut(params, "=")
				q, err := strconv.ParseFloat(strings.TrimSpace(value), 64)
				if !ok || !strings.EqualFold(strings.TrimSpace(key), "q") || err != nil || !(q >= 0 && q <= 1) {
					q = 0
				}
				weight = q
			}
			weights[name] = weight
		}
	}
	var selected representation
	best := -1.0
	for _, option := range variants {
		q, explicit := weights[option.name]
		if !explicit {
			wildcard, any := weights["*"]
			if option.suffix == "" && (!any || wildcard > 0) {
				if best < 0 {
					return option, true
				}
				continue
			}
			q = wildcard
		}
		if q <= 0 || q <= best {
			continue
		}
		if option.suffix != "" {
			if r.Header.Get("Range") != "" {
				continue
			}
			if _, err := fs.Stat(assets, file+option.suffix); err != nil {
				continue
			}
		}
		best = q
		selected = option
	}
	return selected, best >= 0
}

// ServeContent may reject a range or a precondition after headers are set.
// Never let an error replace a cached, working bundle.
type webResponse struct{ http.ResponseWriter }

func (w webResponse) WriteHeader(status int) {
	if status >= 400 {
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Del("Content-Length")
		w.Header().Del("Content-Encoding")
		w.Header().Del("ETag")
	}
	w.ResponseWriter.WriteHeader(status)
}

func serveWebAsset(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		w.Header().Set("Allow", "GET, HEAD")
		http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	name := strings.TrimPrefix(r.URL.Path, "/")
	if name == "" {
		name = "index.html"
	}
	if !fs.ValidPath(name) || strings.HasSuffix(name, ".br") || strings.HasSuffix(name, ".gz") {
		http.NotFound(w, r)
		return
	}
	file := "site/" + name
	bundle := versionedBundle.MatchString(name)
	var enc representation
	h := w.Header()
	if bundle {
		h.Add("Vary", "Accept-Encoding")
		var ok bool
		enc, ok = assetEncoding(r, file)
		if !ok {
			http.Error(w, "No acceptable encoding", http.StatusNotAcceptable)
			return
		}
		file += enc.suffix
	}
	f, err := assets.Open(file)
	if err != nil {
		http.NotFound(w, r)
		return
	}
	defer f.Close()
	info, err := f.Stat()
	reader, seekable := f.(io.ReadSeeker)
	if err != nil || !info.Mode().IsRegular() || !seekable {
		http.NotFound(w, r)
		return
	}
	if bundle || imageFile.MatchString(name) {
		etag, ok := assetTags.Load(file)
		if !ok {
			digest := sha256.New()
			if _, err = io.Copy(digest, reader); err != nil {
				http.Error(w, "Read failed", 500)
				return
			}
			if _, err = reader.Seek(0, io.SeekStart); err != nil {
				http.Error(w, "Seek failed", 500)
				return
			}
			etag = fmt.Sprintf("\"%x\"", digest.Sum(nil))
			assetTags.Store(file, etag)
		}
		h.Set("ETag", etag.(string))
		h.Set("Cache-Control", "private, max-age=0, must-revalidate")
		if bundle {
			h.Set("Cache-Control", "private, max-age=31536000, immutable")
		}
	}
	if enc.suffix != "" {
		h.Set("Content-Type", mime.TypeByExtension(path.Ext(name)))
		h.Set("Content-Encoding", enc.name)
		h.Set("Content-Length", strconv.FormatInt(info.Size(), 10))
	}
	http.ServeContent(webResponse{w}, r, name, time.Time{}, reader)
}
