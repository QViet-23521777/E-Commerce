"use client";

import Link from "next/link";
import type { ReactNode } from "react";

const PLACEHOLDER_IMG = "https://placehold.co/96x96/e2e2e2/6a7a7b?text=IMG"; // i18n-ignore image URL

export interface ProductLineItemProps {
  /**
   * Catalog product id (`/products/:id`). For payment order lines this is
   * `catalogProductId` — their `productId` is the inventory id. No link is
   * rendered when it is missing (e.g. a legacy line), instead of a dead link.
   */
  productId?: string | null;
  name: string;
  image?: string | null;
  /** Size / border / padding of the thumbnail box, e.g. "w-20 h-20 rounded-lg border …". */
  thumbClassName: string;
  /** Fit of the image inside the box. */
  imgClassName?: string;
  nameClassName: string;
  /** Under the name: variant, "Qty: n", … */
  details?: ReactNode;
  /** Beside the name, top-right of the info column (e.g. a remove button). */
  nameAction?: ReactNode;
  /** Full-width row under the info (e.g. quantity stepper + price). */
  footer?: ReactNode;
  /** Right-hand column (e.g. the line total). */
  aside?: ReactNode;
  className?: string;
  infoClassName?: string;
}

/**
 * A horizontal product row used by the cart, checkout and order pages.
 * The image and the name both open the product page.
 */
export default function ProductLineItem({
  productId,
  name,
  image,
  thumbClassName,
  imgClassName = "w-full h-full object-cover",
  nameClassName,
  details,
  nameAction,
  footer,
  aside,
  className = "flex gap-4 items-start",
  infoClassName = "flex-1 min-w-0",
}: ProductLineItemProps) {
  const href = productId ? `/products/${encodeURIComponent(productId)}` : null;

  const thumb = (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={image || PLACEHOLDER_IMG}
      alt={name}
      className={imgClassName}
      onError={(e) => {
        (e.target as HTMLImageElement).src = PLACEHOLDER_IMG;
      }}
    />
  );

  const title = href ? (
    <Link href={href} className={`${nameClassName} hover:underline underline-offset-2`}>
      {name}
    </Link>
  ) : (
    <p className={nameClassName}>{name}</p>
  );

  return (
    <div className={className}>
      {href ? (
        // Same destination as the name: keep it out of the tab order so
        // keyboard users meet one link per product, not two.
        <Link
          href={href}
          tabIndex={-1}
          aria-hidden="true"
          className={`${thumbClassName} block overflow-hidden shrink-0`}
        >
          {thumb}
        </Link>
      ) : (
        <div className={`${thumbClassName} overflow-hidden shrink-0`}>{thumb}</div>
      )}

      <div className={infoClassName}>
        {nameAction ? (
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              {title}
              {details}
            </div>
            {nameAction}
          </div>
        ) : (
          <>
            {title}
            {details}
          </>
        )}
        {footer}
      </div>

      {aside}
    </div>
  );
}
