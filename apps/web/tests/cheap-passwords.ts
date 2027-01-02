/**
 * Makes password hashing cheap for a test file that only needs accounts to exist: about 1 ms a hash instead of 100 to
 * 300. Call it before the first sign-up, and again after `vi.resetModules()`. The real cost stays covered by
 * password.test.ts and password-upgrade.int.test.ts, which must not use this.
 */
export async function cheapPasswords() {
  const { SCRYPT_PARAMS } = await import("@/lib/password");
  Object.assign(SCRYPT_PARAMS, { N: 2 ** 10, p: 1 });
}
