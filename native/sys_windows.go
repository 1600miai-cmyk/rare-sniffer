//go:build windows

package main

import (
	"fmt"
	"io/fs"
	"syscall"
	"unsafe"
)

func ftMs(ft syscall.Filetime) int64 { return ft.Nanoseconds() / 1e6 }

// lastUsed: latest of last write, last access and creation time.
func lastUsed(info fs.FileInfo, m int64) int64 {
	d, ok := info.Sys().(*syscall.Win32FileAttributeData)
	if !ok {
		return m
	}
	u := m
	if a := ftMs(d.LastAccessTime); a > u {
		u = a
	}
	if c := ftMs(d.CreationTime); c > u {
		u = c
	}
	return u
}

var (
	shell32     = syscall.NewLazyDLL("shell32.dll")
	procQueryRB = shell32.NewProc("SHQueryRecycleBinW")
	procEmptyRB = shell32.NewProc("SHEmptyRecycleBinW")
)

type shQueryRBInfo struct {
	cbSize   uint32
	_        uint32
	size     int64
	numItems int64
}

func recycleInfo() (int64, int64, error) {
	var q shQueryRBInfo
	q.cbSize = uint32(unsafe.Sizeof(q))
	r, _, _ := procQueryRB.Call(0, uintptr(unsafe.Pointer(&q)))
	if r != 0 {
		return 0, 0, fmt.Errorf("SHQueryRecycleBin 0x%x", r)
	}
	return q.size, q.numItems, nil
}

func recycleEmpty() error {
	const flags = 0x1 | 0x2 | 0x4 // no confirmation, no progress UI, no sound
	r, _, _ := procEmptyRB.Call(0, 0, flags)
	if r != 0 && r != 0x8000FFFF { // E_UNEXPECTED = already empty
		return fmt.Errorf("SHEmptyRecycleBin 0x%x", r)
	}
	return nil
}
