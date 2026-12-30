import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import list from "@/lib/throwaway-domains.json";
import { isThrowawayEmail, RELAY_DOMAINS } from "@/lib/throwaway-email";

describe("the list", () => {
  it("is the upstream file, unedited", () => {
    const file = `${list.domains.join("\n")}\n`;
    expect(createHash("sha256").update(file).digest("hex")).toBe(list.sha256);
  });

  // A refresh that fails here would lock real people out: don't merge it.
  it("blocks no major mailbox provider, business address or country's second level", async () => {
    const real = `
      gmail.com googlemail.com outlook.com hotmail.com hotmail.co.uk hotmail.fr live.com msn.com
      yahoo.com yahoo.co.uk yahoo.co.in yahoo.co.jp ymail.com rocketmail.com aol.com icloud.com
      me.com mac.com proton.me protonmail.com pm.me fastmail.com fastmail.fm zoho.com zohomail.com
      zohomail.in tuta.com tutanota.com tutamail.com hey.com mailbox.org posteo.de startmail.com
      runbox.com gmx.com gmx.de gmx.net gmx.at web.de t-online.de mail.com yandex.com yandex.ru
      mail.ru orange.fr free.fr laposte.net libero.it wp.pl o2.pl seznam.cz qq.com foxmail.com
      163.com 126.com sina.com naver.com daum.net hanmail.net rediffmail.com comcast.net att.net
      verizon.net sbcglobal.net btinternet.com sky.com bigpond.com uol.com.br shaw.ca
      wlink.com.np shop.com.np school.edu.np shop.co.uk uni.ac.uk shop.com.au shop.com.br
      shop.co.in shop.co.nz shop.co.za shop.co.jp example.com`.trim();
    for (const domain of real.split(/\s+/)) {
      expect(await isThrowawayEmail(`someone@${domain}`), domain).toBe(false);
    }
  });
});

describe("isThrowawayEmail", () => {
  it("refuses a listed domain, its subdomains and any spelling of it", async () => {
    for (const domain of [
      "mailinator.com",
      "MailInator.COM",
      "mailinator.com.",
      "a.b.mailinator.com",
      // Not a name IDNA can convert, but one Better Auth accepts.
      "xn--a.mailinator.com",
      "yopmail.com",
    ]) {
      expect(await isThrowawayEmail(`someone@${domain}`), domain).toBe(true);
    }
    expect(await isThrowawayEmail('"someone@gmail.com"@mailinator.com')).toBe(true);
  });

  it("matches an internationalised name in either form", async () => {
    const domains = new Set(["xn--bcher-kva.example"]);
    for (const domain of ["bücher.example", "BÜCHER.example", "xn--bcher-kva.example"]) {
      expect(await isThrowawayEmail(`someone@${domain}`, domains), domain).toBe(true);
    }
  });

  it("matches whole names only", async () => {
    const domains = new Set(["temp.example"]);
    for (const domain of ["nottemp.example", "temp.example.org", "example", ""]) {
      expect(await isThrowawayEmail(`someone@${domain}`, domains), domain).toBe(false);
    }
  });

  it("never refuses a privacy relay, even one the list has", async () => {
    const everyRelay = new Set(RELAY_DOMAINS);
    for (const domain of RELAY_DOMAINS) {
      expect(await isThrowawayEmail(`mask@${domain}`), domain).toBe(false);
      expect(await isThrowawayEmail(`mask@${domain}`, everyRelay), domain).toBe(false);
      expect(await isThrowawayEmail(`mask@me.${domain}`, everyRelay), domain).toBe(false);
    }
  });
});
