export type PublicSite = { origin: string; operator: string; email: string };

export function readPublicSite(env: Record<string, string | undefined>): PublicSite {
  const { WEB_ORIGIN: origin, OPERATOR_NAME, CONTACT_EMAIL } = env;
  try {
    if (!origin) throw new Error();
    const url = new URL(origin);
    if (url.protocol !== 'https:' || url.origin !== origin) throw new Error();
  } catch {
    throw new Error('Set WEB_ORIGIN to the exact public HTTPS origin (no path or trailing slash).');
  }
  const operator = OPERATOR_NAME?.trim();
  if (
    !operator ||
    operator.length > 200 ||
    Array.from(operator).some((char) => {
      const code = char.charCodeAt(0);
      return code < 32 || code === 127;
    })
  )
    throw new Error('Set OPERATOR_NAME to the confirmed public operator name, on one line.');
  const email = CONTACT_EMAIL?.trim();
  if (
    !email ||
    email.length > 254 ||
    !/^[a-z\d.!#$%&'*+/=^_`{|}~-]+@[a-z\d](?:[a-z\d.-]*[a-z\d])?\.[a-z\d]+$/i.test(email)
  )
    throw new Error('Set CONTACT_EMAIL to one confirmed, monitored public email address.');
  return { origin, operator, email };
}
