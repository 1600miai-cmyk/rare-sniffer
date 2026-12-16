// rsscan: fast parallel directory walker used by Rare Sniffer.
//
// Like WinDirStat's FinderBasic (NtQueryDirectoryFile + FileFullDirectoryInformation),
// sizes and dates come from the directory listing itself: on Windows Go's
// os.ReadDir fills DirEntry.Info() from FindFirstFile/GetFileInformationByHandleEx
// data, so there is no extra call per file.
//
// Output (UTF-8, one record per line, ids assigned in output order, root = 0):
//
//	D \t parent \t mtimeMs \t name
//	F \t parent \t size \t mtimeMs \t usedMs \t name   (usedMs = latest of write/access/creation)
//
// Extra modes: `rsscan --rb-info` prints "bytes items" of the Recycle Bin,
// `rsscan --rb-empty` empties it (Windows only).
//
//	R \t id          (directory fully listed)
//	E \t id          (directory could not be read)
package main

import (
	"bufio"
	"os"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"time"
)

type job struct {
	path string
	id   int64
}
type entry struct {
	name  string
	dir   bool
	size  int64
	mtime int64
	used  int64
}
type result struct {
	job     job
	entries []entry
	err     bool
}

var clean = strings.NewReplacer("\t", " ", "\n", " ", "\r", " ")

func worker(jobs <-chan job, results chan<- result) {
	for j := range jobs {
		ents, err := os.ReadDir(j.path)
		r := result{job: j, err: err != nil && len(ents) == 0}
		r.entries = make([]entry, 0, len(ents))
		for _, e := range ents {
			t := e.Type()
			if t&(os.ModeSymlink|os.ModeIrregular|os.ModeDevice|os.ModeNamedPipe|os.ModeSocket) != 0 {
				continue // links, junctions, special files
			}
			en := entry{name: e.Name(), dir: e.IsDir()}
			if info, ierr := e.Info(); ierr == nil {
				en.mtime = info.ModTime().UnixMilli()
				en.used = lastUsed(info, en.mtime)
				if !en.dir {
					en.size = info.Size()
				}
			}
			r.entries = append(r.entries, en)
		}
		results <- r
	}
}

func main() {
	if len(os.Args) < 2 {
		os.Stderr.WriteString("usage: rsscan <folder>\n")
		os.Exit(2)
	}
	switch os.Args[1] {
	case "--rb-info":
		b, n, err := recycleInfo()
		if err != nil {
			os.Stdout.WriteString("ERR " + err.Error() + "\n")
			os.Exit(1)
		}
		os.Stdout.WriteString(strconv.FormatInt(b, 10) + " " + strconv.FormatInt(n, 10) + "\n")
		return
	case "--apps":
		listApps()
		return
	case "--app-delkey":
		if len(os.Args) < 5 {
			os.Exit(2)
		}
		if err := deleteAppKey(os.Args[2], os.Args[3], os.Args[4]); err != nil {
			os.Stdout.WriteString("ERR " + err.Error() + "\n")
			os.Exit(1)
		}
		os.Stdout.WriteString("OK\n")
		return
	case "--rb-empty":
		if err := recycleEmpty(); err != nil {
			os.Stdout.WriteString("ERR " + err.Error() + "\n")
			os.Exit(1)
		}
		os.Stdout.WriteString("OK\n")
		return
	}
	root, _ := filepath.Abs(os.Args[1])
	w := bufio.NewWriterSize(os.Stdout, 1<<20)
	defer w.Flush()

	n := runtime.NumCPU() * 4
	if n < 16 {
		n = 16
	}
	if n > 64 {
		n = 64
	}
	jobs := make(chan job)
	results := make(chan result, n*2)
	for i := 0; i < n; i++ {
		go worker(jobs, results)
	}

	queue := []job{{root, 0}}
	head, inflight := 0, 0
	next := int64(1)
	last := time.Now()
	buf := make([]byte, 0, 512)
	for head < len(queue) || inflight > 0 {
		var out chan job
		var nj job
		if head < len(queue) {
			out, nj = jobs, queue[head]
		}
		select {
		case out <- nj:
			head++
			inflight++
			if head > 65536 {
				queue = append([]job(nil), queue[head:]...)
				head = 0
			}
		case r := <-results:
			inflight--
			if r.err {
				w.WriteString("E\t" + strconv.FormatInt(r.job.id, 10) + "\n")
			}
			pid := strconv.FormatInt(r.job.id, 10)
			for _, e := range r.entries {
				buf = buf[:0]
				if e.dir {
					buf = append(buf, "D\t"...)
					buf = append(buf, pid...)
					buf = append(buf, '\t')
					buf = strconv.AppendInt(buf, e.mtime, 10)
				} else {
					buf = append(buf, "F\t"...)
					buf = append(buf, pid...)
					buf = append(buf, '\t')
					buf = strconv.AppendInt(buf, e.size, 10)
					buf = append(buf, '\t')
					buf = strconv.AppendInt(buf, e.mtime, 10)
					buf = append(buf, '\t')
					buf = strconv.AppendInt(buf, e.used, 10)
				}
				buf = append(buf, '\t')
				buf = append(buf, clean.Replace(e.name)...)
				buf = append(buf, '\n')
				w.Write(buf)
				if e.dir {
					queue = append(queue, job{filepath.Join(r.job.path, e.name), next})
				}
				next++
			}
			w.WriteString("R\t" + pid + "\n")
			if time.Since(last) > 60*time.Millisecond {
				w.Flush()
				last = time.Now()
			}
		}
	}
	close(jobs)
}
