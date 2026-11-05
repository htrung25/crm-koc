import { EBusinessCode } from '../enum/business-code.enum';

/** Mã của issue đầu tiên mang tên một EBusinessCode; lỗi field thuần thì UNKNOWN_ERROR. */
export function firstBusinessCode(issues: { code: string }[]): EBusinessCode {
  for (const { code } of issues) {
    const value = EBusinessCode[code as keyof typeof EBusinessCode];
    if (value !== undefined) return value;
  }
  return EBusinessCode.UNKNOWN_ERROR;
}
