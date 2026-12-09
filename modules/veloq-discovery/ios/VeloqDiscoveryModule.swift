import ExpoModulesCore
import dnssd

/// Announces one DNS-SD service at a time through Bonjour. A new announcement
/// replaces the one before it. The system answers queries for the app, so the
/// app needs no multicast entitlement, only the service type listed under
/// `NSBonjourServices` and the local network purpose string. The first
/// announcement is what asks the athlete for local network access.
public final class VeloqDiscoveryModule: Module {
  private let lock = NSLock()
  private var service: DNSServiceRef?

  public func definition() -> ModuleDefinition {
    Name("VeloqDiscovery")

    Function("advertise") { (type: String, name: String, port: Int, txt: [String: String]) in
      self.advertise(type: type, name: name, port: port, txt: txt)
    }

    Function("stop") {
      self.stop()
    }

    OnDestroy {
      self.stop()
    }
  }

  private func advertise(type: String, name: String, port: Int, txt: [String: String]) {
    guard let port = UInt16(exactly: port) else { return }
    var record = TXTRecordRef()
    TXTRecordCreate(&record, 0, nil)
    defer { TXTRecordDeallocate(&record) }
    for (key, value) in txt {
      let bytes = Array(value.utf8)
      guard bytes.count <= Int(UInt8.max) else { continue }
      _ = bytes.withUnsafeBytes { buffer in
        TXTRecordSetValue(&record, key, UInt8(bytes.count), buffer.baseAddress)
      }
    }
    lock.lock()
    defer { lock.unlock() }
    release()
    var made: DNSServiceRef?
    let error = DNSServiceRegister(
      &made, 0, 0, name, type, nil, nil, port.bigEndian,
      TXTRecordGetLength(&record), TXTRecordGetBytesPtr(&record), nil, nil)
    guard error == DNSServiceErrorType(kDNSServiceErr_NoError), let made else { return }
    DNSServiceSetDispatchQueue(made, DispatchQueue.main)
    service = made
  }

  private func stop() {
    lock.lock()
    defer { lock.unlock() }
    release()
  }

  /// Ends the announcement held, if any. The caller holds the lock.
  private func release() {
    guard let held = service else { return }
    service = nil
    DNSServiceRefDeallocate(held)
  }
}
