import { createElement } from "react";
import icons from "../lib/crm-icons.json";

type IconNode = { tag: string; attributes: Record<string, string | undefined>; children: IconNode[] };

export default function CrmIcon({ name, size = 18, className }: {
  name: keyof typeof icons; size?: number; className?: string;
}) {
  const render = (node: IconNode, index: number): React.ReactNode =>
    createElement(node.tag, { ...node.attributes, key: index }, node.children.map(render));
  return <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width={size} height={size} fill="none" className={className} aria-hidden="true">{icons[name].map(render)}</svg>;
}
