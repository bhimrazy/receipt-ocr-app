import { createHash } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import list from "@/lib/throwaway-domains.json";
import { isThrowawayEmail, RELAY_DOMAINS } from "@/lib/throwaway-email";

const everyDomain = { has: () => true } as unknown as ReadonlySet<string>;

describe("the list", () => {
  it("matches its recorded checksum", () => {
    const file = `${list.domains.join("\n")}\n`;
    expect(createHash("sha256").update(file).digest("hex")).toBe(list.sha256);
  });

  // A refresh that fails here would lock real people out: don't merge it.
  it("blocks no major mailbox provider or common country suffix", async () => {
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
      shop.co.in shop.co.nz shop.co.za shop.co.jp example.com
      isp.net.np group.org.np office.gov.np shop.net.au group.org.au school.edu.au office.gov.au
      group.org.uk office.gov.uk shop.ltd.uk shop.net.in group.org.in uni.ac.in office.gov.in
      shop.com.mx shop.com.tr shop.com.sg shop.com.vn shop.co.id shop.com.my shop.co.th shop.com.ph
      shop.com.hk shop.com.tw shop.com.cn shop.co.kr shop.com.pk shop.com.bd shop.com.lk
      shop.com.ar shop.com.co shop.com.pe shop.com.ec shop.com.uy shop.co.ke shop.com.ng shop.com.gh
      shop.com.eg shop.com.sa shop.co.il shop.com.ua shop.com.pl shop.com.pt shop.com.es shop.com.gr
      shop.com.cy shop.com.mt shop.co.at shop.or.jp shop.ne.jp`.trim();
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

  it("ignores names longer than a domain can be, and only the domain's length counts", async () => {
    const dotted = `${"a.".repeat(30_000)}com`;
    expect(await isThrowawayEmail(`someone@${dotted}`, everyDomain)).toBe(false);
    expect(await isThrowawayEmail(dotted, everyDomain)).toBe(false);

    const longest = `a${"a.".repeat(119)}mailinator.com`;
    expect(longest).toHaveLength(253);
    expect(await isThrowawayEmail(`someone@${longest}`)).toBe(true);
    expect(await isThrowawayEmail(`someone@a${longest}`)).toBe(false);
    expect(await isThrowawayEmail(`${"a".repeat(400)}@mailinator.com`)).toBe(true);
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

describe("when the list can't be read", () => {
  afterEach(() => {
    vi.doUnmock("@/lib/throwaway-domains.json");
    vi.resetModules();
  });

  it("lets the address through, logs it, and reads the list again next time", async () => {
    let broken = true;
    vi.resetModules();
    vi.doMock("@/lib/throwaway-domains.json", () => ({
      default: {
        get domains() {
          if (broken) throw new SyntaxError("unreadable");
          return ["temp.example"];
        },
      },
    }));
    const { logger } = await import("@/lib/log");
    const error = vi.spyOn(logger, "error").mockImplementation(() => {});
    const { refuseThrowawayEmail } = await import("@/lib/throwaway-email");

    await expect(refuseThrowawayEmail("someone@temp.example", "sign-up")).resolves.toBeUndefined();
    expect(error).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ event: "auth.throwaway_list_failed", kind: "sign-up" }),
    );
    expect(JSON.stringify(error.mock.calls)).not.toContain("temp.example");

    broken = false;
    await expect(refuseThrowawayEmail("someone@temp.example", "sign-up")).rejects.toMatchObject({
      body: { code: "THROWAWAY_EMAIL" },
    });
  });
});
