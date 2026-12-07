package evmception

import (
	"strings"
	"testing"

	"gno.land/p/nt/testutils/v0"
)

func mustAbort(t *testing.T, want string, fn func()) {
	t.Helper()
	r := revive(fn)
	if r == nil {
		t.Fatalf("expected a failure containing %q", want)
	}
	if s, ok := r.(string); !ok || !strings.Contains(s, want) {
		t.Fatalf("got %v, want %q", r, want)
	}
}

func equal(t *testing.T, got, want string) {
	t.Helper()
	if got != want {
		t.Fatalf("got %s, want %s", got, want)
	}
}

func TestCounter(cur realm, t *testing.T) {
	alice := testutils.TestAddress("alice")
	testing.SetRealm(testing.NewUserRealm(alice))
	id := Deploy(cross(cur), "Counter", counterHex, "", "")
	equal(t, Query(id, "count()(uint256)", ""), "0")
	Send(cross(cur), id, "increment()", "")
	SendRaw(cross(cur), id, "0xd09de08a")
	equal(t, Query(id, "count()(uint256)", ""), "2")

	// Simulating a write must not change state.
	Query(id, "increment()", "")
	if out := Render("trace/" + id + "/d09de08a"); !strings.Contains(out, "SSTORE") {
		t.Fatal("trace should show SSTORE")
	}
	equal(t, Query(id, "count()(uint256)", ""), "2")

	Send(cross(cur), id, "decrement()", "")
	Send(cross(cur), id, "decrement()", "")
	mustAbort(t, "Counter: already zero", func() { Send(cross(cur), id, "decrement()", "") })
}

func TestToken(cur realm, t *testing.T) {
	alice, bob := testutils.TestAddress("alice"), testutils.TestAddress("bob")
	testing.SetRealm(testing.NewUserRealm(alice))
	id := Deploy(cross(cur), "Token", tokenHex, "uint256", "1000")
	equal(t, Query(id, "symbol()(string)", ""), `"INCEPT"`)
	equal(t, Send(cross(cur), id, "transfer(address,uint256)(bool)", bob.String()+", 250"), "true")
	Send(cross(cur), id, "approve(address,uint256)(bool)", bob.String()+",100")

	testing.SetRealm(testing.NewUserRealm(bob))
	mustAbort(t, "insufficient balance", func() {
		Send(cross(cur), id, "transfer(address,uint256)(bool)", alice.String()+",251")
	})
	Send(cross(cur), id, "transferFrom(address,address,uint256)(bool)", alice.String()+","+bob.String()+",100")
	equal(t, Query(id, "balanceOf(address)(uint256)", alice.String()), "650")
	equal(t, Query(id, "balanceOf(address)(uint256)", EVMAddress(bob)), "350")
	for _, p := range []string{"", "c/" + id} {
		if !strings.Contains(Render(p), "Token") {
			t.Fatalf("page %q should mention Token", p)
		}
	}
}

func TestBadInput(cur realm, t *testing.T) {
	testing.SetRealm(testing.NewUserRealm(testutils.TestAddress("alice")))
	mustAbort(t, "name may only", func() { Deploy(cross(cur), "a](x)", counterHex, "", "") })
	mustAbort(t, "constructor", func() { Deploy(cross(cur), "Bad", "fe", "", "") })
	mustAbort(t, "no contract", func() { SendRaw(cross(cur), "0x00", "") })
	if !strings.Contains(Render("c/nope"), "Not found") {
		t.Fatal("unknown contract should be not found")
	}
}
