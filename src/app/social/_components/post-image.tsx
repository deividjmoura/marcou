"use client";

import Image from "next/image";
import { useState } from "react";

/** Accessible image fallback/retry; no animations or new motion preferences. */
export function PostImage({
  src,
  alt,
  sizes,
  priority = false,
  className,
}: {
  src: string;
  alt: string;
  sizes: string;
  priority?: boolean;
  className?: string;
}) {
  const [phase, setPhase] = useState<"loading" | "ready" | "error">("loading");
  const [attempt, setAttempt] = useState(0);
  return (
    <>
      {phase !== "error" ? (
        <Image
          key={attempt}
          className={className}
          src={src}
          alt={alt}
          fill
          sizes={sizes}
          priority={priority}
          unoptimized
          onLoad={() => setPhase("ready")}
          onError={() => setPhase("error")}
        />
      ) : null}
      {phase === "loading" ? (
        <span role="status" style={{ position: "absolute", inset: 8 }}>
          Carregando imagem…
        </span>
      ) : null}
      {phase === "error" ? (
        <div
          role="status"
          style={{
            position: "absolute",
            inset: 12,
            display: "grid",
            placeContent: "center",
            gap: 8,
          }}
        >
          <span>Imagem indisponível: {alt}</span>
          <button
            type="button"
            style={{ minHeight: 44, minWidth: 44 }}
            onClick={() => {
              setAttempt((n) => n + 1);
              setPhase("loading");
            }}
          >
            Tentar carregar novamente
          </button>
        </div>
      ) : null}
    </>
  );
}
