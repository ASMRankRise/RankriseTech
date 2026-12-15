import Link from "next/link";
import { routeHref } from "@/lib/routes";

export function Wordmark() {
  return (
    <Link className="wordmark" href={routeHref("/")} aria-label="RankRise Technologies home">
      <img
        className="wordmark-logo wordmark-logo--dark"
        src="/rankrise-logo.svg"
        alt=""
        aria-hidden="true"
        width={155}
        height={46}
      />
      <img
        className="wordmark-logo wordmark-logo--light"
        src="/rankrise-logo-white.svg"
        alt=""
        aria-hidden="true"
        width={155}
        height={46}
      />
    </Link>
  );
}
