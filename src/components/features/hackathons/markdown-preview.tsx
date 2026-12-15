"use client";

import * as React from "react";
import {
  parseSafeMarkdown,
  type SafeInlineNode,
  type SafeMarkdownBlock,
} from "@/lib/hackathons/markdown";

function renderInlines(inlines: readonly SafeInlineNode[], keyPrefix: string): React.ReactNode[] {
  return inlines.map((node, idx) => {
    const key = `${keyPrefix}-${String(idx)}`;
    if (node.type === "text") {
      return <React.Fragment key={key}>{node.value}</React.Fragment>;
    }
    if (node.type === "strong") {
      return (
        <strong key={key} className="font-semibold text-text">
          {node.value}
        </strong>
      );
    }
    if (node.type === "em") {
      return (
        <em key={key} className="italic">
          {node.value}
        </em>
      );
    }
    if (node.type === "code") {
      return (
        <code
          key={key}
          className="rounded border border-border bg-bg px-1 py-0.5 font-mono text-xs text-accent"
        >
          {node.value}
        </code>
      );
    }
    return (
      <a
        key={key}
        href={node.href}
        target={node.external ? "_blank" : undefined}
        rel={node.external ? "noopener noreferrer nofollow" : undefined}
        className="text-accent underline decoration-accent/60 underline-offset-2 hover:text-info"
      >
        {node.label}
      </a>
    );
  });
}

function renderBlock(block: SafeMarkdownBlock, idx: number): React.ReactNode {
  const key = `md-b-${String(idx)}`;
  if (block.type === "heading") {
    if (block.level === 1) {
      return (
        <h3 key={key} className="text-base font-semibold text-text">
          {renderInlines(block.inlines, key)}
        </h3>
      );
    }
    if (block.level === 2) {
      return (
        <h4 key={key} className="text-sm font-semibold text-text">
          {renderInlines(block.inlines, key)}
        </h4>
      );
    }
    return (
      <h5 key={key} className="text-xs font-semibold tracking-wide text-muted uppercase">
        {renderInlines(block.inlines, key)}
      </h5>
    );
  }

  if (block.type === "paragraph") {
    return (
      <p key={key} className="text-sm leading-relaxed text-text">
        {renderInlines(block.inlines, key)}
      </p>
    );
  }

  if (block.type === "blockquote") {
    return (
      <blockquote key={key} className="border-l-2 border-accent pl-3 text-sm text-muted italic">
        {renderInlines(block.inlines, key)}
      </blockquote>
    );
  }

  if (block.type === "code") {
    return (
      <pre
        key={key}
        className="overflow-x-auto rounded-md border border-border bg-bg p-3 font-mono text-xs text-text"
      >
        <code>{block.content}</code>
      </pre>
    );
  }

  const ListTag = block.ordered ? "ol" : "ul";
  return (
    <ListTag
      key={key}
      className={
        block.ordered
          ? "list-decimal space-y-1 pl-5 text-sm text-text"
          : "list-disc space-y-1 pl-5 text-sm text-text"
      }
    >
      {block.items.map((item, itemIdx) => (
        <li key={`${key}-li-${String(itemIdx)}`}>
          {renderInlines(item, `${key}-${String(itemIdx)}`)}
        </li>
      ))}
    </ListTag>
  );
}

export interface MarkdownPreviewProps {
  content: string;
}

/**
 * XSS-safe Markdown renderer built strictly from React elements (zero dangerouslySetInnerHTML).
 * External links always include `rel="noopener noreferrer nofollow"`.
 */
export function MarkdownPreview({ content }: MarkdownPreviewProps) {
  const blocks = React.useMemo(() => parseSafeMarkdown(content), [content]);

  if (blocks.length === 0) {
    return (
      <p className="font-mono text-xs text-muted">
        $ No notes yet. Switch to Edit to write Markdown.
      </p>
    );
  }

  return <div className="space-y-2.5">{blocks.map(renderBlock)}</div>;
}
