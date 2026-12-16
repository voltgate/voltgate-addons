// Verschlüsselung der TPAP-Sitzung: AES-128-CCM (Tag 16 Byte, Nonce 12 Byte). Schlüssel und
// Basis-Nonce per HKDF aus dem gemeinsamen Geheimnis; die letzten 4 Byte der Nonce sind die
// Sequenznummer. Portiert aus `tpap_cipher.rs` des tapo-Crates 0.13.0 (MIT)
import { createCipheriv, createDecipheriv } from "node:crypto";
import { hkdfSha256 } from "./crypto.js";

const SEQ_LENGTH = 4;
const TAG_LENGTH = 16;

export class TpapCipher {
  private readonly key: Buffer;
  private readonly baseNonce: Buffer;
  private seq: number;

  constructor(sharedKey: Uint8Array, startSeq: number) {
    this.key = hkdfSha256(sharedKey, "tp-kdf-salt-aes128-key", "tp-kdf-info-aes128-key", 16);
    this.baseNonce = hkdfSha256(sharedKey, "tp-kdf-salt-aes128-iv", "tp-kdf-info-aes128-iv", 12);
    this.seq = startSeq | 0;
  }

  /** Verschlüsselt unter der nächsten Sequenznummer: Body = Sequenz ‖ Chiffrat ‖ Tag */
  encrypt(data: string): { body: Buffer; seq: number } {
    const seq = this.seq;
    this.seq = (this.seq + 1) | 0;
    const cipher = createCipheriv("aes-128-ccm", this.key, this.nonce(seq), {
      authTagLength: TAG_LENGTH,
    });
    const encrypted = Buffer.concat([cipher.update(data, "utf8"), cipher.final()]);
    const prefix = Buffer.alloc(SEQ_LENGTH);
    prefix.writeInt32BE(seq);
    return { body: Buffer.concat([prefix, encrypted, cipher.getAuthTag()]), seq };
  }

  /** Entschlüsselt die Antwort auf die Anfrage mit `seq`; das Gerät antwortet unter derselben */
  decrypt(seq: number, body: Buffer): string {
    if (body.length < SEQ_LENGTH + TAG_LENGTH)
      throw new Error(`Response of ${body.length} bytes is too short`);
    const bodySeq = body.readInt32BE(0);
    if (bodySeq !== seq)
      throw new Error(`Response has the sequence number ${bodySeq}, the request ${seq}`);
    const decipher = createDecipheriv("aes-128-ccm", this.key, this.nonce(seq), {
      authTagLength: TAG_LENGTH,
    });
    decipher.setAuthTag(body.subarray(body.length - TAG_LENGTH));
    const encrypted = body.subarray(SEQ_LENGTH, body.length - TAG_LENGTH);
    return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString("utf8");
  }

  /** Die ersten 8 Byte der Basis-Nonce, dann die Sequenznummer */
  private nonce(seq: number): Buffer {
    const nonce = Buffer.alloc(12);
    this.baseNonce.copy(nonce, 0, 0, 8);
    nonce.writeInt32BE(seq, 8);
    return nonce;
  }
}
