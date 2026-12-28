"use client";

import { Notice } from "@/modules/shop/ui";

export default function ErrorPage({ retry }: { retry: () => void }) {
  return <Notice title="Couldn’t open this screen" message="Please try loading it again."
    error action="Try again" onAction={retry} />;
}
