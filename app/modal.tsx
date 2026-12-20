"use client";

import { useEffect, useId, useRef } from "react";
import type { ReactNode } from "react";
import { X } from "lucide-react";

export default function Modal({
  title,
  onClose,
  children,
  wide = false,
  drawer = false,
  className = "",
  preventClose = false,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  wide?: boolean;
  drawer?: boolean;
  className?: string;
  preventClose?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const closing = useRef(false);
  const titleId = useId();
  useEffect(() => {
    const d = ref.current;
    const oldOverflow = document.body.style.overflow;
    if (drawer) document.body.style.overflow = "hidden";
    d?.showModal();
    return () => {
      d?.getAnimations().forEach((animation) => animation.cancel());
      d?.close();
      if (drawer) document.body.style.overflow = oldOverflow;
    };
  }, [drawer]);
  function close() {
    const dialog = ref.current;
    if (!dialog || closing.current || preventClose) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      onClose();
      return;
    }
    closing.current = true;
    dialog.dataset.closing = "true";
    const style = getComputedStyle(dialog);
    dialog
      .animate(
        [
          { opacity: style.opacity, transform: style.transform },
          { opacity: 0, transform: drawer ? "translateX(calc(100% + 16px))" : className.includes("ncustomer-dialog") ? "scale(.9)" : "translateY(8px) scale(.98)" },
        ],
        {
          duration: drawer ? 250 : className.includes("ncustomer-dialog") ? 150 : 160,
          easing: drawer || className.includes("ncustomer-dialog") ? "ease" : "cubic-bezier(.4, 0, 1, 1)",
          fill: "forwards",
        },
      )
      .finished.then(onClose, () => {});
  }
  return (
    <dialog
      ref={ref}
      className={`modal ${wide ? "wide-modal" : ""} ${drawer ? "crm-drawer" : ""} ${className}`}
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onClickCapture={(e) => {
        if ((e.target as Element).closest("[data-close-dialog]")) {
          e.stopPropagation();
          close();
        }
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <div className="modal-heading">
        <h2 id={titleId}>{title}</h2>
        <button type="button" className="icon-button" aria-label="Close dialog" onClick={close} disabled={preventClose}><X size={18} /></button>
      </div>
      {children}
    </dialog>
  );
}
