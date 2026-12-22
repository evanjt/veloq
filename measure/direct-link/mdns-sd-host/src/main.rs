//! Register one service whose host is a name chosen by the caller, and hold it.
//!
//!     mdns-sd-host <name.local> <address>
//!
//! The crate registers services only, so the chosen name rides on a service
//! of an invented type. `ask-name.py` and `hear-names.py` then show what a
//! question for the name gets and what is said unasked.

use mdns_sd::{IfKind, ServiceDaemon, ServiceInfo};

fn main() {
    let mut args = std::env::args().skip(1);
    let usage = "mdns-sd-host <name.local> <address>";
    let name = args.next().expect(usage);
    let address = args.next().expect(usage);
    let daemon = ServiceDaemon::new().expect("daemon");
    daemon.enable_interface(IfKind::LoopbackV4).expect("loopback");
    let host = format!("{}.", name.trim_end_matches('.'));
    let info = ServiceInfo::new("_probe._udp.local.", "probe", &host, address.as_str(), 47800, None)
        .expect("service info");
    daemon.register(info).expect("register");
    println!("registered {host} at {address}");
    loop {
        std::thread::park();
    }
}
