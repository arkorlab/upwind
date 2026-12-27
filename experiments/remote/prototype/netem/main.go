// A packet-level network emulator for kernels built without sch_netem.
//
// It creates two network namespaces joined by a pair of TUN devices, and carries every IP packet
// between them through a queue with a delay, a jitter, a loss rate and a bandwidth. Everything that
// crosses it (SSH, HTTP, WebSocket) is real TCP, so slow start, window limits and retransmission
// behave as they do on a link with those properties.
//
//	netem -rtt 20ms -mbps 100 -loss 0.1 -jitter 2ms
//
// Conditions can be changed while it runs: it reads `rtt_ms mbps loss_percent jitter_ms` lines from
// stdin and answers `ok`. RTT is split evenly over the two directions.
package main

import (
	"bufio"
	"flag"
	"fmt"
	"math/rand"
	"os"
	"os/exec"
	"strings"
	"sync/atomic"
	"time"
	"unsafe"

	"syscall"
)

type link struct {
	oneWay  time.Duration
	jitter  time.Duration
	loss    float64
	bytesPS float64
}

var current atomic.Pointer[link]
var dropped, carried, carriedBytes atomic.Int64

func set(rttMS, mbps, loss, jitterMS float64) {
	current.Store(&link{
		oneWay:  time.Duration(rttMS / 2 * float64(time.Millisecond)),
		jitter:  time.Duration(jitterMS * float64(time.Millisecond)),
		loss:    loss / 100,
		bytesPS: mbps * 1e6 / 8,
	})
}

func openTun(name string) int {
	fd, err := syscall.Open("/dev/net/tun", syscall.O_RDWR|syscall.O_CLOEXEC, 0)
	check(err)
	var req [40]byte
	copy(req[:], name)
	*(*uint16)(unsafe.Pointer(&req[16])) = 0x0001 | 0x1000 // IFF_TUN | IFF_NO_PI
	_, _, errno := syscall.Syscall(syscall.SYS_IOCTL, uintptr(fd), 0x400454ca, uintptr(unsafe.Pointer(&req)))
	if errno != 0 {
		check(errno)
	}
	return fd
}

type packet struct {
	at   time.Time
	data []byte
}

// carry moves packets one way. The queue in front of the bandwidth limit holds 100 ms, as a home
// router's might; past that, packets are dropped, which is how TCP learns the bandwidth.
func carry(from, to int, seed int64) {
	queue := make(chan packet, 1<<16)
	random := rand.New(rand.NewSource(seed))
	go func() {
		for p := range queue {
			if wait := time.Until(p.at); wait > 0 {
				time.Sleep(wait)
			}
			syscall.Write(to, p.data)
		}
	}()
	var free, last time.Time
	buffer := make([]byte, 65536)
	for {
		n, err := syscall.Read(from, buffer)
		if err == syscall.EINTR || err == syscall.EAGAIN {
			continue
		}
		check(err)
		now, l := time.Now(), current.Load()
		if l.loss > 0 && random.Float64() < l.loss {
			dropped.Add(1)
			continue
		}
		sent := now
		if l.bytesPS > 0 {
			if free.Before(now) {
				free = now
			}
			if free.Sub(now) > 100*time.Millisecond {
				dropped.Add(1)
				continue
			}
			free = free.Add(time.Duration(float64(n) / l.bytesPS * float64(time.Second)))
			sent = free
		}
		at := sent.Add(l.oneWay)
		if l.jitter > 0 {
			at = at.Add(time.Duration(random.Float64() * float64(l.jitter)))
		}
		// Jitter delays packets and never reorders them.
		if at.Before(last) {
			at = last
		}
		last = at
		carried.Add(1)
		carriedBytes.Add(int64(n))
		queue <- packet{at, append([]byte(nil), buffer[:n]...)}
	}
}

func check(err error) {
	if err != nil {
		panic(err)
	}
}

func ip(args string) {
	if out, err := exec.Command("ip", strings.Fields(args)...).CombinedOutput(); err != nil {
		panic(fmt.Sprintf("ip %s: %s", args, out))
	}
}

func main() {
	prefix := flag.String("prefix", "ur", "namespaces are <prefix>-local and <prefix>-remote")
	rtt := flag.Duration("rtt", 0, "round-trip time")
	mbps := flag.Float64("mbps", 0, "bandwidth each way, 0 for no limit")
	loss := flag.Float64("loss", 0, "packet loss each way, in percent")
	jitter := flag.Duration("jitter", 0, "added delay each way, uniform from 0 to this")
	flag.Parse()
	set(float64(*rtt)/1e6, *mbps, *loss, float64(*jitter)/1e6)

	var fds [2]int
	addresses := [2]string{"10.77.0.1", "10.77.0.2"}
	for i, side := range []string{"local", "remote"} {
		ns, dev := *prefix+"-"+side, *prefix+side[:1]
		exec.Command("ip", "netns", "del", ns).Run()
		ip("netns add " + ns)
		fds[i] = openTun(dev)
		ip("link set " + dev + " netns " + ns)
		ip("-n " + ns + " link set lo up")
		ip("-n " + ns + " addr add " + addresses[i] + " peer " + addresses[1-i] + " dev " + dev)
		ip("-n " + ns + " link set " + dev + " mtu 1500 txqueuelen 10000 up")
	}
	go carry(fds[0], fds[1], 1)
	go carry(fds[1], fds[0], 2)
	fmt.Println("ready")

	lines := bufio.NewScanner(os.Stdin)
	for lines.Scan() {
		var r, m, l, j float64
		if lines.Text() == "stats" {
			fmt.Println(carried.Load(), dropped.Load(), carriedBytes.Load())
			continue
		}
		if n, _ := fmt.Sscan(lines.Text(), &r, &m, &l, &j); n != 4 {
			fmt.Println("error: expected rtt_ms mbps loss_percent jitter_ms")
			continue
		}
		set(r, m, l, j)
		fmt.Println("ok")
	}
}
