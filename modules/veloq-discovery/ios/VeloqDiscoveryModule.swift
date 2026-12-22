import ExpoModulesCore
import Darwin
import dnssd

/// Announces one DNS-SD service at a time through Bonjour. A new announcement
/// replaces the one before it. The system answers queries for the app, so the
/// app needs no multicast entitlement, only the service type listed under
/// `NSBonjourServices` and the local network purpose string. The first
/// announcement is what asks the athlete for local network access.
public final class VeloqDiscoveryModule: Module {
  private let lock = NSLock()
  private var service: DNSServiceRef?
  /// The one connection to the system's responder that holds every name's
  /// address record, and the record held for each name and address.
  private var connection: DNSServiceRef?
  private var records: [String: DNSRecordRef] = [:]
  /// Whether the system reported an error for the announcement made last. A
  /// refused local network permission arrives this way, and the cause is not
  /// read from the number.
  private var failed = false

  public func definition() -> ModuleDefinition {
    Name("VeloqDiscovery")

    Function("advertise") { (type: String, name: String, port: Int, txt: [String: String]) in
      self.advertise(type: type, name: name, port: port, txt: txt)
    }

    Function("stop") {
      self.stop()
    }

    // The system's responder answers the phone's private network names, which
    // an app may not answer from a socket of its own. Each call carries the
    // whole list, so a name that is gone from it is withdrawn.
    Function("syncNames") { (names: [[String: String]]) in
      self.syncNames(names)
    }

    // The system's responder answers for the app on iOS, which holds no
    // multicast socket and so needs no lock.
    Function("registrationFailed") { () -> Bool in
      self.lock.lock()
      defer { self.lock.unlock() }
      return self.failed
    }

    Function("holdMulticast") { (hold: Bool) in _ = hold }

    OnDestroy {
      self.stop()
      self.syncNames([])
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
    failed = false
    var made: DNSServiceRef?
    let error = DNSServiceRegister(
      &made, 0, 0, name, type, nil, nil, port.bigEndian,
      TXTRecordGetLength(&record), TXTRecordGetBytesPtr(&record), Self.announced,
      Unmanaged.passUnretained(self).toOpaque())
    guard error == DNSServiceErrorType(kDNSServiceErr_NoError), let made else {
      failed = true
      return
    }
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

  /// Registers an address record for each name and address wanted and removes
  /// each held record that is no longer wanted. The system probes a unique
  /// name before it answers, and denies the AAAA query itself. An empty list
  /// ends the connection, which withdraws every record.
  private func syncNames(_ names: [[String: String]]) {
    lock.lock()
    defer { lock.unlock() }
    var wanted: [String: (name: String, address: in_addr)] = [:]
    for entry in names {
      guard let name = entry["name"], let text = entry["address"] else { continue }
      var address = in_addr()
      guard inet_pton(AF_INET, text, &address) == 1 else { continue }
      wanted["\(name)|\(text)"] = (name, address)
    }
    if wanted.isEmpty {
      releaseNames()
      return
    }
    if connection == nil {
      var made: DNSServiceRef?
      guard DNSServiceCreateConnection(&made) == DNSServiceErrorType(kDNSServiceErr_NoError),
        let made
      else { return }
      DNSServiceSetDispatchQueue(made, DispatchQueue.main)
      connection = made
    }
    guard let connection else { return }
    for (key, record) in records where wanted[key] == nil {
      DNSServiceRemoveRecord(connection, record, 0)
      records[key] = nil
    }
    for (key, entry) in wanted where records[key] == nil {
      var address = entry.address
      let interface = interfaceIndex(of: entry.address)
      var record: DNSRecordRef?
      let error = DNSServiceRegisterRecord(
        connection, &record, DNSServiceFlags(kDNSServiceFlagsUnique), interface, entry.name,
        UInt16(kDNSServiceType_A), UInt16(kDNSServiceClass_IN), UInt16(MemoryLayout<in_addr>.size),
        &address, 120, Self.registered, nil)
      if error == DNSServiceErrorType(kDNSServiceErr_NoError), let record {
        records[key] = record
      }
    }
  }

  /// The system's answer to the announcement. Any error marks it failed.
  private static let announced: DNSServiceRegisterReply = { _, _, error, _, _, _, context in
    guard error != DNSServiceErrorType(kDNSServiceErr_NoError), let context else { return }
    let module = Unmanaged<VeloqDiscoveryModule>.fromOpaque(context).takeUnretainedValue()
    module.lock.lock()
    module.failed = true
    module.lock.unlock()
  }

  /// The reply to a registration. It reads nothing yet: a `kDNSServiceErr_PolicyDenied`
  /// here means local network access was refused and the name stays unanswered.
  private static let registered: DNSServiceRegisterRecordReply = { _, _, _, _, _ in }

  /// The index of the interface that holds `address`, or 0 for every one.
  private func interfaceIndex(of address: in_addr) -> UInt32 {
    var list: UnsafeMutablePointer<ifaddrs>?
    guard getifaddrs(&list) == 0, let first = list else { return 0 }
    defer { freeifaddrs(list) }
    var cursor: UnsafeMutablePointer<ifaddrs>? = first
    while let entry = cursor?.pointee {
      if let socket = entry.ifa_addr, socket.pointee.sa_family == UInt8(AF_INET) {
        let held = socket.withMemoryRebound(to: sockaddr_in.self, capacity: 1) {
          $0.pointee.sin_addr.s_addr
        }
        if held == address.s_addr { return if_nametoindex(entry.ifa_name) }
      }
      cursor = entry.ifa_next
    }
    return 0
  }

  /// Ends the connection and with it every record. The caller holds the lock.
  private func releaseNames() {
    records.removeAll()
    guard let held = connection else { return }
    connection = nil
    DNSServiceRefDeallocate(held)
  }
}
