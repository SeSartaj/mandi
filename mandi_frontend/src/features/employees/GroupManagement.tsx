import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { AppDialog } from "@/components/public/AppDialog";
import { AppErrorState } from "@/components/public/AppErrorState";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { api, errorMessage } from "@/lib/api";
type Group = { id: number; name: string; permission_ids: number[] };
type Directory = { groups: Group[]; permissions: { id: number; name: string; code: string }[] };
export function GroupManagement({ onClose }: { onClose: () => void }) {
 const { t } = useTranslation(); const client = useQueryClient();
 const [selected, setSelected] = useState<number | null>(null); const [name, setName] = useState(""); const [permissions, setPermissions] = useState<number[]>([]);
 const data = useQuery({ queryKey: ["group-management"], queryFn: async () => (await api.get<Directory>("/group-management/")).data });
 const reset = () => { client.invalidateQueries({ queryKey: ["group-management"] }); client.invalidateQueries({ queryKey: ["permission-groups"] }); setSelected(null); setName(""); setPermissions([]); };
 const save = useMutation({ mutationFn: () => selected === null ? api.post("/group-management/", { name, permission_ids: permissions }) : api.patch(`/group-management/${selected}/`, { name, permission_ids: permissions }), onSuccess: reset });
 const remove = useMutation({ mutationFn: (id: number) => api.delete(`/group-management/${id}/`), onSuccess: reset });
 return <AppDialog open onOpenChange={v => { if (!v) onClose(); }} title={t("Manage permission groups")} size="lg" contentClassName="max-h-[90vh] overflow-y-auto"><div className="space-y-4">
 {data.error && <AppErrorState message={errorMessage(data.error)} onRetry={() => data.refetch()} />}
 <div className="flex flex-wrap gap-2">{data.data?.groups.map(g => <Button key={g.id} type="button" variant={selected === g.id ? "default" : "outline"} onClick={() => { setSelected(g.id); setName(g.name); setPermissions(g.permission_ids); }}>{t(g.name)}</Button>)}<Button type="button" variant="secondary" onClick={() => { setSelected(null); setName(""); setPermissions([]); }}>{t("New group")}</Button></div>
 <label className="block space-y-1 text-sm"><span>{t("Group name")}</span><Input value={name} onChange={e => setName(e.target.value)} /></label><p className="text-sm font-semibold">{t("Django permissions")}</p>
 <div className="grid max-h-80 gap-2 overflow-y-auto rounded-lg border p-3 sm:grid-cols-2">{data.data?.permissions.map(p => <label key={p.id} className="flex items-start gap-2 text-sm"><input className="mt-1" type="checkbox" checked={permissions.includes(p.id)} onChange={() => setPermissions(permissions.includes(p.id) ? permissions.filter(id => id !== p.id) : [...permissions, p.id])} /><span>{p.name}<span className="text-muted-foreground block text-xs">{p.code}</span></span></label>)}</div>
 {(save.error || remove.error) && <p className="text-destructive text-sm">{errorMessage(save.error || remove.error)}</p>}
 <div className="flex flex-wrap justify-end gap-2">{selected !== null && <Button variant="destructive" type="button" disabled={remove.isPending} onClick={() => { if (window.confirm(t("Delete this group? Users will lose its permissions."))) remove.mutate(selected); }}>{t("Delete group")}</Button>}<Button type="button" disabled={!name.trim() || save.isPending || !data.data} onClick={() => save.mutate()}>{t("Save")}</Button></div>
 </div></AppDialog>;
}
