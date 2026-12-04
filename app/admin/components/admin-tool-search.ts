import type { AdminTool } from "./admin-tool-catalog";

export function filterAdminTools(tools: readonly AdminTool[], query: string): AdminTool[] {
  const words = query.normalize("NFKC").toLowerCase().trim().split(/[\s,]+/u).filter(Boolean);
  return tools.filter((tool) => {
    const searchable = [tool.title, tool.group, tool.description, tool.aliases ?? ""].join(" ").normalize("NFKC").toLowerCase();
    return words.every((word) => searchable.includes(word));
  });
}
