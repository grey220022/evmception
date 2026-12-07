package evm

import (
	"strings"
	"testing"
)

func unhex(s string) []byte {
	b, err := ParseHex(s)
	if err != nil {
		panic(err)
	}
	return b
}

// Every opcode result must equal what a real EVM returned.
func TestOpcodesMatchRealEVM(t *testing.T) {
	for _, v := range opVectors {
		r := Run(&Context{Code: string(unhex(v[0]))})
		if got := hexString(r.Return); !r.OK() || got != v[1] {
			t.Errorf("%s\n got %s %s\nwant %s", v[0], got, r.Err, v[1])
		}
	}
}

// Whole solc-compiled contracts must behave as on a real EVM: address, runtime
// code, return data, revert data and events.
func TestContractsMatchRealEVM(t *testing.T) {
	for _, s := range scenarios {
		storage := map[string]string{}
		load := func(k string) string { return storage[k] }
		commit := func(r *Result) {
			for _, w := range r.Writes {
				storage[w.Key] = w.Value
			}
		}
		from := string(unhex(s.from))
		addr := CreateAddress(from, s.nonce)
		if hexString([]byte(addr)) != s.addr {
			t.Fatalf("%s: address %x, want %s", s.name, addr, s.addr)
		}
		r := Run(&Context{Code: string(unhex(s.code)), Address: addr, Caller: from, Load: load})
		if !r.OK() || hexString(r.Return) != s.runtime {
			t.Fatalf("%s: constructor: %s", s.name, r.Failure())
		}
		commit(r)
		code := string(r.Return)
		for i, c := range s.calls {
			r := Run(&Context{Code: code, Input: unhex(c.input), Address: addr, Caller: string(unhex(c.from)), Load: load})
			var logs []string
			for _, l := range r.Logs {
				logs = append(logs, hexString([]byte(strings.Join(l.Topics, "")))+":"+hexString(l.Data))
			}
			if r.OK() != c.ok || hexString(r.Return) != c.ret || strings.Join(logs, ";") != c.logs {
				t.Errorf("%s call %d: ok=%t ret=%s logs=%s (%s)", s.name, i, r.OK(), hexString(r.Return), strings.Join(logs, ";"), r.Failure())
			}
			commit(r)
		}
	}
}

func TestHalts(t *testing.T) {
	for _, c := range [][2]string{
		{"01", "stack underflow"},
		{"600456", "invalid jump"},
		{"6003565b", ""},               // jumps to a real JUMPDEST
		{"600456605b", "invalid jump"}, // 0x5b inside PUSH data is not one
		{"fe", "INVALID"},
		{"0c", "stack underflow"},
		{"5f5f5f5f5f5f5ff1", "unsupported opcode CALL"},
		{"60017f" + strings.Repeat("ff", 32) + "52", "memory limit"},
		{"5b5f5f56", "stack overflow"},
	} {
		r := Run(&Context{Code: string(unhex(c[0]))})
		if c[1] == "" && !r.OK() || !strings.Contains(r.Err, c[1]) {
			t.Errorf("%s: got %q, want %q", c[0], r.Err, c[1])
		}
	}
}

func TestRevertDropsWrites(t *testing.T) {
	r := Run(&Context{Code: string(unhex("60015f555f5ffd"))})
	if !r.Reverted || len(r.Writes) != 0 {
		t.Fatal("a revert must not return writes")
	}
}

func TestABI(t *testing.T) {
	data, err := EncodeCall("transfer(address,uint256)(bool)", "0x00000000000000000000000000000000000000ff, 250")
	want := "a9059cbb" + strings.Repeat("0", 62) + "ff" + strings.Repeat("0", 62) + "fa"
	if err != nil || hexString(data) != want {
		t.Fatalf("got %x %v", data, err)
	}
	for _, c := range [][2]string{{"uint8", "256"}, {"uint256", "-1"}, {"int8", "128"}, {"uint", "1"}, {"address", "0x12"}, {"bool", "1"}, {"string", "x"}, {"uint256", ""}} {
		if _, err := EncodeArgs(c[0], c[1]); err == nil {
			t.Errorf("%s %q should be rejected", c[0], c[1])
		}
	}
	w, err := EncodeArgs("int8", "-128")
	if err != nil {
		t.Fatal(err)
	}
	if s, err := DecodeReturn("f()(int8)", w); err != nil || s != "-128" {
		t.Fatalf("got %q %v", s, err)
	}
}

// Cancun opcodes, checked by hand because the reference EVM ran Shanghai rules.
func TestCancunOpcodes(t *testing.T) {
	for _, c := range [][2]string{
		// TSTORE(7, 42); return TLOAD(7)
		{"602a60075d60075c5f5260205ff3", strings.Repeat("0", 62) + "2a"},
		// mem[0:4] = 01020304; MCOPY(dst=1, src=0, len=3) overlaps; return mem[0:4]
		{"630102030460e01b5f5260035f60015e60045ff3", "01010203"},
	} {
		r := Run(&Context{Code: string(unhex(c[0]))})
		if got := hexString(r.Return); !r.OK() || got != c[1] {
			t.Errorf("%s: got %s %s, want %s", c[0], got, r.Err, c[1])
		}
		if len(r.Writes) != 0 {
			t.Error("transient storage must not persist")
		}
	}
}
