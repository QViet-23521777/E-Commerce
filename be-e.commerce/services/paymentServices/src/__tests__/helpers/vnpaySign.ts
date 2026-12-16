// Signs a VNPay query the way vnpay.service.ts verifies it (that file does not
// export its signer and stays unchanged, spec §9).
import crypto from "crypto";

const encode = (value: string) => encodeURIComponent(value).replace(/%20/g, "+");

export const signVnpayQuery = (params: Record<string, string>): Record<string, string> => {
  const clean: Record<string, string> = {};
  for (const [k, v] of Object.entries(params)) {
    if (k === "vnp_SecureHash" || k === "vnp_SecureHashType") continue;
    clean[k] = v;
  }
  const query = Object.keys(clean)
    .sort()
    .map((k) => `${encode(k)}=${encode(clean[k])}`)
    .join("&");
  const hash = crypto
    .createHmac("sha512", process.env.VNPAY_HASH_SECRET ?? "")
    .update(Buffer.from(query, "utf-8"))
    .digest("hex");
  return { ...clean, vnp_SecureHash: hash };
};
