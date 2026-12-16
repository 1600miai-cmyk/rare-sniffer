//go:build windows

package main

import (
	"encoding/json"
	"os"
	"strings"

	"golang.org/x/sys/windows/registry"
)

// One installed program, read from the Windows "Uninstall" registry keys
// (the same list as Settings > Apps).
type app struct {
	Name      string `json:"name"`
	Publisher string `json:"publisher,omitempty"`
	Version   string `json:"version,omitempty"`
	Date      string `json:"date,omitempty"`
	SizeKB    uint64 `json:"sizeKB,omitempty"`
	Location  string `json:"location,omitempty"`
	Uninstall string `json:"uninstall,omitempty"`
	Quiet     string `json:"quiet,omitempty"`
	Icon      string `json:"icon,omitempty"`
	Key       string `json:"key"`
	Hive      string `json:"hive"`
	View      string `json:"view"`
}

func listApps() {
	type src struct {
		root registry.Key
		hive string
		path string
		view string
		acc  uint32
	}
	const p = `SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall`
	srcs := []src{
		{registry.LOCAL_MACHINE, "HKLM", p, "64", registry.WOW64_64KEY},
		{registry.LOCAL_MACHINE, "HKLM", p, "32", registry.WOW64_32KEY},
		{registry.CURRENT_USER, "HKCU", p, "64", 0},
	}
	seen := map[string]bool{}
	out := []app{}
	for _, s := range srcs {
		k, err := registry.OpenKey(s.root, s.path, registry.READ|s.acc)
		if err != nil {
			continue
		}
		names, _ := k.ReadSubKeyNames(-1)
		k.Close()
		for _, n := range names {
			sk, err := registry.OpenKey(s.root, s.path+`\`+n, registry.READ|s.acc)
			if err != nil {
				continue
			}
			str := func(v string) string { x, _, _ := sk.GetStringValue(v); return strings.TrimSpace(x) }
			num := func(v string) uint64 { x, _, _ := sk.GetIntegerValue(v); return x }
			a := app{Name: str("DisplayName"), Publisher: str("Publisher"), Version: str("DisplayVersion"),
				Date: str("InstallDate"), SizeKB: num("EstimatedSize"), Location: str("InstallLocation"),
				Uninstall: str("UninstallString"), Quiet: str("QuietUninstallString"), Icon: str("DisplayIcon"),
				Key: s.path + `\` + n, Hive: s.hive, View: s.view}
			sys := num("SystemComponent")
			parent := str("ParentKeyName")
			sk.Close()
			if a.Name == "" || sys == 1 || parent != "" || (a.Uninstall == "" && a.Quiet == "") {
				continue
			}
			id := strings.ToLower(a.Name + "|" + a.Version)
			if seen[id] {
				continue
			}
			seen[id] = true
			out = append(out, a)
		}
	}
	json.NewEncoder(os.Stdout).Encode(out)
}

func deleteAppKey(hive, key, view string) error {
	root := registry.LOCAL_MACHINE
	if hive == "HKCU" {
		root = registry.CURRENT_USER
	}
	acc := uint32(registry.WOW64_64KEY)
	if view == "32" {
		acc = registry.WOW64_32KEY
	}
	if !strings.HasPrefix(strings.ToLower(key), strings.ToLower(`SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\`)) {
		return os.ErrPermission
	}
	parentPath := key[:strings.LastIndex(key, `\`)]
	name := key[strings.LastIndex(key, `\`)+1:]
	k, err := registry.OpenKey(root, parentPath, registry.ALL_ACCESS|acc)
	if err != nil {
		return err
	}
	defer k.Close()
	return registry.DeleteKey(k, name)
}
