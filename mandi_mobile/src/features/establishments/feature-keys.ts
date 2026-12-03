export const establishmentKeys = {
  all: ["establishments"] as const,
  list: (search: string) => ["establishments", "list", search] as const,
  detail: (id: string) => ["establishments", "detail", id] as const,
  inspections: (id: string) => ["establishments", "inspections", id] as const,
};
