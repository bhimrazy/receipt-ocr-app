import { describe, expect, it } from "vitest";
import { withoutJpegMetadata } from "../src/jpeg-metadata";

const ascii = (text: string) => [...new TextEncoder().encode(text)];
const segment = (marker: number, payload: number[]) => [
  ...[0xff, marker, (payload.length + 2) >> 8, (payload.length + 2) & 0xff],
  ...payload,
];
const SOI = [0xff, 0xd8];
const EOI = [0xff, 0xd9];
const JFIF = segment(0xe0, [...ascii("JFIF\0"), 1, 1, 0, 0, 72, 0, 72, 0, 0]);
const ICC = segment(0xe2, [...ascii("ICC_PROFILE\0"), 1, 1, 9, 9]);
const ADOBE = segment(0xee, [...ascii("Adobe"), 0, 100, 0, 0, 0, 0, 0]);
const FRAME = segment(0xc0, [8, 0x06, 0x40, 0x04, 0xb0, 1, 1, 0x11, 0]);
/** Compressed data holding a stuffed 0xFF and a restart marker, neither of which ends the scan. */
const SCAN = [...segment(0xda, [1, 1, 0, 0, 63, 0]), 5, 0xff, 0x00, 6, 0xff, 0xd0, 7];

/** EXIF with a GPS directory: 27.7172 N (as degrees, minutes, seconds). */
const GPS = [
  ...ascii("Exif\0\0"),
  ...[0x4d, 0x4d, 0, 42, 0, 0, 0, 8],
  // IFD0: one entry, the GPS directory's offset.
  ...[0, 1, 0x88, 0x25, 0, 4, 0, 0, 0, 1, 0, 0, 0, 26, 0, 0, 0, 0],
  // GPS directory: latitude reference and latitude.
  ...[0, 2, 0, 1, 0, 2, 0, 0, 0, 2, 0x4e, 0, 0, 0],
  ...[0, 2, 0, 5, 0, 0, 0, 3, 0, 0, 0, 56, 0, 0, 0, 0],
  ...[0, 0, 0, 27, 0, 0, 0, 1, 0, 0, 0, 43, 0, 0, 0, 1, 0, 0, 0, 2, 0, 0, 0, 1],
];
const strip = (...parts: number[][]) => withoutJpegMetadata(new Uint8Array(parts.flat()));
const bytes = (...parts: number[][]) => new Uint8Array(parts.flat());

describe("withoutJpegMetadata", () => {
  it("removes EXIF with its GPS position, XMP, IPTC and comments, and keeps the image", () => {
    const stripped = strip(
      SOI,
      segment(0xe1, GPS),
      JFIF,
      segment(0xe1, ascii("http://ns.adobe.com/xap/1.0/\0<x:xmpmeta/>")),
      ICC,
      segment(0xed, ascii("Photoshop 3.0\0")),
      ADOBE,
      segment(0xfe, ascii("Jane's phone")),
      FRAME,
      SCAN,
      EOI,
    );
    expect(stripped).toEqual(bytes(SOI, JFIF, ICC, ADOBE, FRAME, SCAN, EOI));
  });

  it("removes them between the scans of a progressive image, and what follows the image", () => {
    const second = bytes(SOI, segment(0xe1, GPS), FRAME, SCAN, EOI);
    expect(
      strip(SOI, FRAME, SCAN, segment(0xe1, GPS), [0xff], SCAN, EOI, [...second], ascii("video")),
    ).toEqual(bytes(SOI, FRAME, SCAN, SCAN, EOI));
  });

  it("removes a needed segment's marker when it holds something else", () => {
    expect(strip(SOI, segment(0xe2, ascii("MPF\0...")), FRAME, SCAN, EOI)).toEqual(
      bytes(SOI, FRAME, SCAN, EOI),
    );
  });

  it("refuses what it can't follow to the end", () => {
    expect(strip(ascii("%PDF-1.7"))).toBeNull();
    expect(strip(SOI, FRAME, SCAN)).toBeNull();
    expect(strip(SOI, FRAME, [0, 0, 0], EOI)).toBeNull();
    expect(strip(SOI, [0xff, 0xe1, 0xff, 0xff, 1, 2])).toBeNull();
    expect(strip(SOI, [0xff, 0xe1, 0, 0], EOI)).toBeNull();
    expect(strip([])).toBeNull();
  });
});
