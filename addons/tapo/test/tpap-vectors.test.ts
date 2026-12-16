// Testvektoren aus dem tapo-Crate 0.13.0 (`tpap_spake2p.rs`, `tpap_cipher.rs`, `crypto.rs`) und
// aus RFC 9383 Anhang C (SPAKE2+-P256-SHA256-HKDF-SHA256-HMAC-SHA256)
import { describe, expect, it } from "vitest";
import { TpapCipher } from "../src/tpap/cipher.js";
import { credentialOf } from "../src/tpap/credential.js";
import { sha256Crypt } from "../src/tpap/sha-crypt.js";
import {
  deriveW0W1,
  prove,
  proveWith,
  scalarFromWide,
  verifyConfirm,
} from "../src/tpap/spake2p.js";
import { registrationOf } from "../src/tpap/protocol.js";

const hex = (value: string) => Buffer.from(value, "hex");
const scalar = (value: string) => scalarFromWide(hex(value));
const toHex = (value: Uint8Array) => Buffer.from(value).toString("hex");

describe("SPAKE2+ (RFC 9383 Anhang C)", () => {
  it("berechnet Anteil, Bestätigungen und gemeinsamen Schlüssel des Testvektors", () => {
    const proof = proveWith({
      w0: scalar("bb8e1bbcf3c48f62c08db243652ae55d3e5586053fca77102994f23ad95491b3"),
      w1: scalar("7e945f34d78785b8a3ef44d0df5a1a97d6b3b460409a345ca7830387a74b1dba"),
      x: scalar("d1232c8e8693d02368976c174e2088851b8365d0d79a9eee709c6a05a2fad539"),
      context: Buffer.from("SPAKE2+-P256-SHA256-HKDF-SHA256-HMAC-SHA256 Test Vectors"),
      proverIdentity: Buffer.from("client"),
      verifierIdentity: Buffer.from("server"),
      deviceShare: hex(
        "04c0f65da0d11927bdf5d560c69e1d7d939a05b0e88291887d679fcadea75810fb" +
          "5cc1ca7494db39e82ff2f50665255d76173e09986ab46742c798a9a68437b048",
      ),
    });
    expect(toHex(proof.share)).toBe(
      "04ef3bd051bf78a2234ec0df197f7828060fe9856503579bb1733009042c15c0c1" +
        "de127727f418b5966afadfdd95a6e4591d171056b333dab97a79c7193e341727",
    );
    expect(toHex(proof.confirm)).toBe(
      "926cc713504b9b4d76c9162ded04b5493e89109f6d89462cd33adc46fda27527",
    );
    expect(toHex(proof.sharedKey)).toBe(
      "0c5f8ccd1413423a54f6c1fb26ff01534a87f893779c6e68666d772bfd91f3e7",
    );
    expect(toHex(proof.verifierConfirmKey)).toBe(
      "ccd53c7c1fa37b64a462b40db8be101cedcf838950162902054e644b400f1680",
    );
    const verifierConfirm = hex("9747bcc4f8fe9f63defee53ac9b07876d907d55047e6ff2def2e7529089d3e68");
    expect(verifyConfirm(proof, verifierConfirm)).toBe(true);
    expect(verifyConfirm(proof, proof.confirm)).toBe(false);
  });

  it("lehnt einen Anteil außerhalb der Kurve ab", () => {
    const share = Buffer.concat([Buffer.from([4]), Buffer.alloc(64, 1)]);
    const input = { credential: "c", salt: Buffer.alloc(16), iterations: 1 };
    const randoms = { userRandom: Buffer.alloc(32), deviceRandom: Buffer.alloc(32) };
    expect(() => prove({ ...input, ...randoms, deviceShare: share })).toThrow(/P-256/);
  });
});

describe("TPAP-Hilfen (Testvektoren des Crates)", () => {
  it("reduziert breite Skalare modulo der Gruppenordnung", () => {
    const order = "ffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551";
    expect(scalar("05")).toBe(5n);
    expect(scalar(order)).toBe(0n);
    expect(
      scalar(`01${"00".repeat(32)}`)
        .toString(16)
        .padStart(64, "0"),
    ).toBe("00000000ffffffff00000000000000004319055258e8617b0c46353d039cdaaf");
    expect(scalar("ff".repeat(40)).toString(16)).toBe(
      "fffffffe00000001431905529c0166cd22159165b6faae70f756a571fc632550",
    );
  });

  it("leitet w0 und w1 aus der PBKDF2-Ausgabe ab", () => {
    const { w0, w1 } = deriveW0W1(
      "f3bbbd66a63d4bf1747940578ec3d0103530e21d",
      Buffer.from("0123456789abcdef"),
      3000,
    );
    expect(w0.toString(16)).toBe(
      "f01588c03f935783a7c530a83ab1ade1a3261b13005521b6946dc5c7ad259f2c",
    );
    expect(w1.toString(16)).toBe(
      "de9bd4a17ba3b23e2a26fbf5ae94010c68f5e0e34388fe6ec227fcb45bd0b42e",
    );
  });

  it("verschlüsselt mit AES-128-CCM wie der Known-Answer-Test", () => {
    const sharedKey = Buffer.from(Array.from({ length: 32 }, (_, i) => i));
    const message = '{"method":"get_device_info"}';
    const cipher = new TpapCipher(sharedKey, 0x01020304);
    const { body, seq } = cipher.encrypt(message);
    expect(seq).toBe(0x01020304);
    expect(body.toString("hex")).toBe(
      "01020304c0331c1c36a5df4ce0c68e5a27b2667ebf842dc994a3fd24b9e860a60fab76d4" +
        "b66b9b669d95cca10c012f13",
    );
    expect(cipher.decrypt(seq, body)).toBe(message);
    const next = cipher.encrypt(message);
    expect(() => cipher.decrypt(next.seq, body)).toThrow(/sequence number/);
    expect(() => cipher.decrypt(0, Buffer.alloc(19))).toThrow(/too short/);
  });

  it("wählt das Passwort nach extra_crypt", () => {
    const shadow = (params: object) => ({ type: "password_shadow", params });
    expect(credentialOf("hunter2", shadow({ passwd_id: 2 }))).toBe(
      "f3bbbd66a63d4bf1747940578ec3d0103530e21d",
    );
    expect(credentialOf("hunter2", shadow({ passwd_id: 4 }))).toBe("hunter2");
    const five = { passwd_id: 5, passwd_rounds: 5000, passwd_salt: "SanLv2iJ5eS/8F85" };
    expect(credentialOf("hunter2", shadow(five))).toBe(
      "$5$SanLv2iJ5eS/8F85$bpyBLtYAtKvh8tnNopK6r.tH3KYe39JLToe4minczu6",
    );
    expect(() => credentialOf("hunter2", undefined)).toThrow(/extra_crypt/);
    expect(() => credentialOf("hunter2", shadow({ passwd_id: 3 }))).toThrow(/"passwd_id":3/);
    expect(() => credentialOf("hunter2", shadow({ passwd_id: 5 }))).toThrow(/passwd_id/);
  });

  it("berechnet SHA-256-crypt wie die Testvektoren der Spezifikation", () => {
    expect(sha256Crypt("Hello world!", "saltstring")).toBe(
      "$5$saltstring$5B8vYYiY.CVt1RlTTf8KbXBH3hsxY/GNooZaBBGWEc5",
    );
    expect(sha256Crypt("Hello world!", "saltstringsaltstring", 10000)).toBe(
      "$5$rounds=10000$saltstringsaltst$3xv.VbSHBb41AL9AvLeujZkZRBAwqFMz2.opqey6IcA",
    );
  });

  it("prüft die Antwort auf pake_register", () => {
    const valid = {
      dev_random: Buffer.alloc(32, 1).toString("base64"),
      dev_salt: Buffer.alloc(16, 2).toString("base64"),
      dev_share: Buffer.alloc(65, 3).toString("base64"),
      cipher_suites: 1,
      iterations: 3000,
      encryption: "aes_128_ccm",
    };
    expect(registrationOf(valid).iterations).toBe(3000);
    expect(() => registrationOf({ ...valid, cipher_suites: 2 })).toThrow(/cipher suite 2/);
    expect(() => registrationOf({ ...valid, encryption: "aes_256_gcm" })).toThrow(/aes_256_gcm/);
    expect(() => registrationOf({ ...valid, iterations: 100_001 })).toThrow(/100001/);
    const shortRandom = Buffer.alloc(31).toString("base64");
    expect(() => registrationOf({ ...valid, dev_random: shortRandom })).toThrow(/31 bytes/);
  });
});
