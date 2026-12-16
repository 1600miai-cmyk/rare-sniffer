//go:build !windows

package main

import (
	"errors"
	"io/fs"
	"os"
	"syscall"
)

func lastUsed(info fs.FileInfo, m int64) int64 {
	st, ok := info.Sys().(*syscall.Stat_t)
	if !ok {
		return m
	}
	u := m
	if a := st.Atim.Sec*1000 + st.Atim.Nsec/1e6; a > u {
		u = a
	}
	return u
}

func recycleInfo() (int64, int64, error) { return 0, 0, nil }
func recycleEmpty() error                { return errors.New("only on Windows") }

func listApps()                                 { os.Stdout.WriteString("[]\n") }
func deleteAppKey(hive, key, view string) error { return errors.New("only on Windows") }
