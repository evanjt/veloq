import CryptoKit
import Foundation

// AES-256-GCM through CryptoKit's public interface. The key is 32 bytes, the
// nonce 12 and the tag 16, which is the layout the sealed container writes.
// Each call returns 0 on success and 1 when the input did not authenticate or
// could not be processed.

private func bytes(_ pointer: UnsafePointer<UInt8>?, _ count: Int) -> Data {
    guard let pointer = pointer, count > 0 else { return Data() }
    return Data(bytes: pointer, count: count)
}

@_cdecl("veloq_aes_gcm_seal")
public func veloqAesGcmSeal(
    _ key: UnsafePointer<UInt8>,
    _ nonce: UnsafePointer<UInt8>,
    _ aad: UnsafePointer<UInt8>?,
    _ aadLen: Int,
    _ input: UnsafePointer<UInt8>?,
    _ inputLen: Int,
    _ output: UnsafeMutablePointer<UInt8>?,
    _ tag: UnsafeMutablePointer<UInt8>
) -> Int32 {
    do {
        let symmetricKey = SymmetricKey(data: Data(bytes: key, count: 32))
        let gcmNonce = try AES.GCM.Nonce(data: Data(bytes: nonce, count: 12))
        let box = try AES.GCM.seal(
            bytes(input, inputLen),
            using: symmetricKey,
            nonce: gcmNonce,
            authenticating: bytes(aad, aadLen)
        )
        guard box.ciphertext.count == inputLen, box.tag.count == 16 else { return 1 }
        if inputLen > 0, let output = output {
            box.ciphertext.copyBytes(to: output, count: inputLen)
        }
        box.tag.copyBytes(to: tag, count: 16)
        return 0
    } catch {
        return 1
    }
}

@_cdecl("veloq_aes_gcm_open")
public func veloqAesGcmOpen(
    _ key: UnsafePointer<UInt8>,
    _ nonce: UnsafePointer<UInt8>,
    _ aad: UnsafePointer<UInt8>?,
    _ aadLen: Int,
    _ input: UnsafePointer<UInt8>?,
    _ inputLen: Int,
    _ tag: UnsafePointer<UInt8>,
    _ output: UnsafeMutablePointer<UInt8>?
) -> Int32 {
    do {
        let symmetricKey = SymmetricKey(data: Data(bytes: key, count: 32))
        let gcmNonce = try AES.GCM.Nonce(data: Data(bytes: nonce, count: 12))
        let box = try AES.GCM.SealedBox(
            nonce: gcmNonce,
            ciphertext: bytes(input, inputLen),
            tag: Data(bytes: tag, count: 16)
        )
        let plain = try AES.GCM.open(box, using: symmetricKey, authenticating: bytes(aad, aadLen))
        guard plain.count == inputLen else { return 1 }
        if inputLen > 0, let output = output {
            plain.copyBytes(to: output, count: inputLen)
        }
        return 0
    } catch {
        return 1
    }
}
