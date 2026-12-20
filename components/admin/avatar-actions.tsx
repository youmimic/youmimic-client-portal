"use client";

import { LookBackgroundSelect } from "@/components/admin/look-background-select";
import { LookCutoutCell } from "@/components/admin/look-cutout-cell";
import { useState } from "react";
import { useRouter } from "next/navigation";
import Image from "next/image";
import { UserCircle2, GripVertical } from "lucide-react";
import {
  DndContext,
  closestCenter,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  verticalListSortingStrategy,
  useSortable,
  arrayMove,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { LinkAvatarGroupDialog } from "@/components/admin/link-avatar-group-dialog";

type ActionState = { loading: boolean; error: string | null };
const idle: ActionState = { loading: false, error: null };

async function apiCall(url: string, method: string, body?: Record<string, unknown>) {
  const res = await fetch(url, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) {
    const json = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(json.error ?? `Request failed (${res.status})`);
  }
  return res.json().catch(() => ({}));
}

const STATUS_LABEL: Record<string, string> = {
  pending: "Pending",
  processing: "Processing",
  training: "Training",
  pending_consent: "Awaiting consent",
  ready: "Ready",
  active: "Active",
  failed: "Failed",
  error: "Error",
};

const STATUS_CLASS: Record<string, string> = {
  ready: "text-green-600 dark:text-green-400",
  active: "text-green-600 dark:text-green-400",
  failed: "text-destructive",
  error: "text-destructive",
  processing: "text-blue-600 dark:text-blue-400",
  training: "text-blue-600 dark:text-blue-400",
  pending_consent: "text-amber-600 dark:text-amber-400",
};

type Look = {
  id: string;
  name: string;
  heygenLookId: string;
  status: string;
  previewUrl: string | null;
  backgroundRemoval: string;
  cutoutStatus: string;
  cutoutUrl: string | null;
  // AI looks are made by the client from a description (lib/looks/ai-looks.ts).
  source?: string;
  prompt?: string | null;
  // Photos the client added to guide it (they confirmed they own them).
  referenceImageUrls?: string[];
};

type Avatar = {
  id: string;
  name: string;
  status: string;
  heygenAvatarId: string | null;
  enterpriseId: string | null;
  previewUrl: string | null;
  lookCount: number;
  looks: Look[];
};

type EnterpriseOption = { id: string; name: string };

const NO_ENTERPRISE = "__none__";

function AvatarThumbnail({ previewUrl, name }: { previewUrl: string | null; name: string }) {
  if (previewUrl) {
    return (
      <div className="relative h-11 w-11 shrink-0 overflow-hidden rounded-md bg-muted">
        <Image src={previewUrl} alt={`${name} preview`} fill unoptimized className="object-cover" sizes="44px" />
      </div>
    );
  }
  return (
    <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-md bg-muted">
      <UserCircle2 className="h-6 w-6 text-muted-foreground/40" aria-hidden="true" />
    </div>
  );
}

function SortableLookRow({
  look,
  canManage,
  onRemove,
}: {
  look: Look;
  canManage: boolean;
  onRemove: (look: Look) => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: look.id });
  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.5 : 1,
  };

  return (
    <div ref={setNodeRef} style={style} className="flex items-center justify-between gap-3">
      <div className="flex items-center gap-1.5 min-w-0">
        {canManage && (
          <button
            type="button"
            {...attributes}
            {...listeners}
            className="shrink-0 cursor-grab touch-none rounded p-1 text-muted-foreground/40 hover:text-muted-foreground active:cursor-grabbing"
            aria-label={`Reorder ${look.name}`}
          >
            <GripVertical className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        )}
        <AvatarThumbnail previewUrl={look.previewUrl} name={look.name} />
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 truncate">
            {look.name}
            {look.source === "AI" && (
              <span
                className="rounded-full bg-violet-100 px-1.5 py-0.5 text-[10px] font-medium text-violet-800 dark:bg-violet-900/30 dark:text-violet-300"
                title={look.prompt ? `Made by the client from: ${look.prompt}` : "Made by the client"}
              >
                AI look
              </span>
            )}
          </div>
          <div className="text-xs text-muted-foreground">
            <span className={STATUS_CLASS[look.status] ?? ""}>{STATUS_LABEL[look.status] ?? look.status}</span>
            {" · "}
            <span className="font-mono truncate">{look.heygenLookId}</span>
          </div>
          {look.source === "AI" && (look.referenceImageUrls?.length ?? 0) > 0 && (
            <div className="mt-1 flex items-center gap-1 text-xs text-muted-foreground">
              Client photos:
              {look.referenceImageUrls!.map((url, i) => (
                <a
                  key={url}
                  href={url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="block h-7 w-7 overflow-hidden rounded ring-1 ring-foreground/10 hover:ring-primary"
                  title={`Open client photo ${i + 1}`}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element -- small admin thumbnail of a Blob URL */}
                  <img src={url} alt={`Client photo ${i + 1}`} className="h-full w-full object-cover" />
                </a>
              ))}
            </div>
          )}
          {canManage && (
            <div className="mt-1">
              <LookBackgroundSelect lookId={look.id} lookName={look.name} initial={look.backgroundRemoval} />
            </div>
          )}
          {canManage && (
            <div className="mt-1">
              <LookCutoutCell
                lookId={look.id}
                lookName={look.name}
                status={look.cutoutStatus}
                url={look.cutoutUrl}
                lookReady={look.status === "ready"}
              />
            </div>
          )}
        </div>
      </div>
      {canManage && (
        <Button
          variant="ghost"
          size="xs"
          className="shrink-0 text-destructive hover:text-destructive"
          onClick={() => onRemove(look)}
        >
          Remove
        </Button>
      )}
    </div>
  );
}

// One independent drag-and-drop list per avatar — each needs its own stable
// DndContext id (an avatar's own id works fine here, unlike
// QuickLinksSidebar's case, since this never renders two copies of the same
// avatar's list at once). Keeps its own local order so dragging animates
// immediately; reverts to the server's order if the reorder request fails.
function SortableLooksList({
  userId,
  avatarId,
  looks,
  canManage,
  onRemove,
}: {
  userId: string;
  avatarId: string;
  looks: Look[];
  canManage: boolean;
  onRemove: (look: Look) => void;
}) {
  const router = useRouter();
  const [ordered, setOrdered] = useState(looks);

  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }));

  async function handleDragEnd(event: DragEndEvent) {
    const { active, over } = event;
    if (!over || active.id === over.id) return;

    const oldIndex = ordered.findIndex((l) => l.id === active.id);
    const newIndex = ordered.findIndex((l) => l.id === over.id);
    const previous = ordered;
    const reordered = arrayMove(ordered, oldIndex, newIndex);
    setOrdered(reordered);

    try {
      await apiCall(`/api/admin/users/${userId}/avatars/${avatarId}/looks/reorder`, "POST", {
        orderedIds: reordered.map((l) => l.id),
      });
      router.refresh();
    } catch {
      setOrdered(previous);
    }
  }

  if (!canManage) {
    return (
      <div className="mt-2 ml-14 space-y-1.5">
        {ordered.map((look) => (
          <SortableLookRow key={look.id} look={look} canManage={false} onRemove={onRemove} />
        ))}
      </div>
    );
  }

  return (
    <div className="mt-2 ml-14 space-y-1.5">
      <DndContext id={`avatar-looks-${avatarId}`} sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
        <SortableContext items={ordered.map((l) => l.id)} strategy={verticalListSortingStrategy}>
          {ordered.map((look) => (
            <SortableLookRow key={look.id} look={look} canManage={canManage} onRemove={onRemove} />
          ))}
        </SortableContext>
      </DndContext>
    </div>
  );
}

export function UserAvatarsCard({
  userId,
  avatars,
  enterpriseOptions,
  canManage,
}: {
  userId: string;
  avatars: Avatar[];
  enterpriseOptions: EnterpriseOption[];
  canManage: boolean;
}) {
  const router = useRouter();
  const [addOpen, setAddOpen] = useState(false);
  const [editing, setEditing] = useState<Avatar | null>(null);
  const [removing, setRemoving] = useState<Avatar | null>(null);
  const [removingLook, setRemovingLook] = useState<{ avatarId: string; look: Look } | null>(null);
  const [removeLookState, setRemoveLookState] = useState<ActionState>(idle);

  const [name, setName] = useState("");
  const [heygenAvatarId, setHeygenAvatarId] = useState("");
  const [enterpriseId, setEnterpriseId] = useState(NO_ENTERPRISE);
  const [state, setState] = useState<ActionState>(idle);

  const [syncingId, setSyncingId] = useState<string | null>(null);
  const [syncError, setSyncError] = useState<{ avatarId: string; message: string } | null>(null);

  const [addingLookTo, setAddingLookTo] = useState<Avatar | null>(null);
  const [lookId, setLookId] = useState("");
  const [lookState, setLookState] = useState<ActionState>(idle);

  const [testingId, setTestingId] = useState<string | null>(null);
  const [testError, setTestError] = useState<{ avatarId: string; message: string } | null>(null);

  async function handleSync(avatar: Avatar) {
    setSyncingId(avatar.id);
    setSyncError(null);
    try {
      await apiCall(`/api/admin/users/${userId}/avatars/${avatar.id}/sync`, "POST");
      router.refresh();
    } catch (e) {
      setSyncError({ avatarId: avatar.id, message: e instanceof Error ? e.message : "Unknown error" });
    } finally {
      setSyncingId(null);
    }
  }

  function resetForm() {
    setName("");
    setHeygenAvatarId("");
    setEnterpriseId(NO_ENTERPRISE);
    setState(idle);
  }

  function openAdd() {
    resetForm();
    setAddOpen(true);
  }

  function openEdit(avatar: Avatar) {
    setName(avatar.name);
    setHeygenAvatarId(avatar.heygenAvatarId ?? "");
    setEnterpriseId(avatar.enterpriseId ?? NO_ENTERPRISE);
    setState(idle);
    setEditing(avatar);
  }

  async function handleAdd() {
    setState({ loading: true, error: null });
    try {
      await apiCall(`/api/admin/users/${userId}/avatars`, "POST", {
        name,
        ...(heygenAvatarId ? { heygenAvatarId } : {}),
        ...(enterpriseId !== NO_ENTERPRISE ? { enterpriseId } : {}),
      });
      setAddOpen(false);
      resetForm();
      router.refresh();
    } catch (e) {
      setState({ loading: false, error: e instanceof Error ? e.message : "Unknown error" });
    }
  }

  async function handleEdit() {
    if (!editing) return;
    setState({ loading: true, error: null });
    try {
      await apiCall(`/api/admin/users/${userId}/avatars/${editing.id}`, "PATCH", {
        name,
        heygenAvatarId: heygenAvatarId || null,
        enterpriseId: enterpriseId !== NO_ENTERPRISE ? enterpriseId : null,
      });
      setEditing(null);
      router.refresh();
    } catch (e) {
      setState({ loading: false, error: e instanceof Error ? e.message : "Unknown error" });
    }
  }

  async function handleTestAvatar(avatar: Avatar) {
    if (!avatar.heygenAvatarId) return;
    setTestingId(avatar.id);
    setTestError(null);
    try {
      const company = enterpriseOptions.find((e) => e.id === avatar.enterpriseId)?.name ?? null;
      const json = (await apiCall("/api/admin/avatars/test-link", "POST", {
        heygenId: avatar.heygenAvatarId,
        name: avatar.name,
        company,
      })) as { avatarId: string; script: string };
      router.push(`/dashboard/avatars/${json.avatarId}/studio?script=${encodeURIComponent(json.script)}`);
    } catch (e) {
      setTestError({ avatarId: avatar.id, message: e instanceof Error ? e.message : "Unknown error" });
      setTestingId(null);
    }
  }

  function openAddLook(avatar: Avatar) {
    setLookId("");
    setLookState(idle);
    setAddingLookTo(avatar);
  }

  async function handleAddLook() {
    if (!addingLookTo) return;
    setLookState({ loading: true, error: null });
    try {
      await apiCall(`/api/admin/users/${userId}/avatars/${addingLookTo.id}/looks`, "POST", { heygenLookId: lookId });
      setAddingLookTo(null);
      router.refresh();
    } catch (e) {
      setLookState({ loading: false, error: e instanceof Error ? e.message : "Unknown error" });
    }
  }

  async function handleRemove() {
    if (!removing) return;
    setState({ loading: true, error: null });
    try {
      await apiCall(`/api/admin/users/${userId}/avatars/${removing.id}`, "DELETE");
      setRemoving(null);
      setState(idle);
      router.refresh();
    } catch (e) {
      setState({ loading: false, error: e instanceof Error ? e.message : "Unknown error" });
    }
  }

  async function handleRemoveLook() {
    if (!removingLook) return;
    setRemoveLookState({ loading: true, error: null });
    try {
      await apiCall(
        `/api/admin/users/${userId}/avatars/${removingLook.avatarId}/looks/${removingLook.look.id}`,
        "DELETE",
      );
      setRemovingLook(null);
      setRemoveLookState(idle);
      router.refresh();
    } catch (e) {
      setRemoveLookState({ loading: false, error: e instanceof Error ? e.message : "Unknown error" });
    }
  }

  return (
    <>
      <div className="space-y-3 text-sm">
        {avatars.length === 0 ? (
          <p className="text-muted-foreground">No avatars linked yet.</p>
        ) : (
          avatars.map((avatar) => (
            <div key={avatar.id} className="py-2 border-t first:border-t-0">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <AvatarThumbnail previewUrl={avatar.previewUrl} name={avatar.name} />
                <div className="min-w-0">
                  <div className="font-medium truncate">{avatar.name}</div>
                  <div className="text-xs text-muted-foreground">
                    <span className={STATUS_CLASS[avatar.status] ?? ""}>
                      {STATUS_LABEL[avatar.status] ?? avatar.status}
                    </span>
                    {avatar.lookCount > 0 ? (
                      <>
                        {" · "}
                        {avatar.lookCount === 1 ? "1 look" : `${avatar.lookCount} looks`} (HeyGen import)
                      </>
                    ) : (
                      avatar.heygenAvatarId && (
                        <>
                          {" · "}
                          <span className="font-mono truncate">{avatar.heygenAvatarId}</span>
                        </>
                      )
                    )}
                    {avatar.enterpriseId && (
                      <>
                        {" · "}
                        {enterpriseOptions.find((e) => e.id === avatar.enterpriseId)?.name ?? "Unknown enterprise"}
                      </>
                    )}
                  </div>
                  {syncError?.avatarId === avatar.id && (
                    <p className="text-xs text-destructive">{syncError.message}</p>
                  )}
                  {testError?.avatarId === avatar.id && (
                    <p className="text-xs text-destructive">{testError.message}</p>
                  )}
                </div>
              </div>
              {canManage && (
                <div className="flex gap-1 shrink-0">
                  <Button
                    variant="ghost"
                    size="xs"
                    disabled={syncingId === avatar.id}
                    onClick={() => handleSync(avatar)}
                  >
                    {syncingId === avatar.id ? "Syncing…" : "Sync now"}
                  </Button>
                  <Button variant="ghost" size="xs" onClick={() => openEdit(avatar)}>
                    Edit
                  </Button>
                  {avatar.heygenAvatarId && (
                    <Button variant="ghost" size="xs" onClick={() => openAddLook(avatar)}>
                      Add look
                    </Button>
                  )}
                  {avatar.heygenAvatarId && (
                    <Button
                      variant="ghost"
                      size="xs"
                      title="Link this avatar to your own admin account and open the video creator to generate a real test video"
                      disabled={testingId === avatar.id}
                      onClick={() => handleTestAvatar(avatar)}
                    >
                      {testingId === avatar.id ? "Linking…" : "Test avatar"}
                    </Button>
                  )}
                  <Button
                    variant="ghost"
                    size="xs"
                    className="text-destructive hover:text-destructive"
                    onClick={() => setRemoving(avatar)}
                  >
                    Remove
                  </Button>
                </div>
              )}
            </div>
            {avatar.looks.length > 0 && (
              <SortableLooksList
                // Remounts (resetting local drag order) whenever the server's
                // own order actually changes — e.g. a refresh after adding or
                // removing a look — without needing an effect to sync state.
                key={avatar.looks.map((l) => l.id).join(",")}
                userId={userId}
                avatarId={avatar.id}
                looks={avatar.looks}
                canManage={canManage}
                onRemove={(look) => setRemovingLook({ avatarId: avatar.id, look })}
              />
            )}
            </div>
          ))
        )}
        {canManage && (
          <div className="flex gap-2">
            <Button variant="outline" size="sm" onClick={openAdd}>
              Link Avatar
            </Button>
            <LinkAvatarGroupDialog userId={userId} enterpriseOptions={enterpriseOptions} />
          </div>
        )}
      </div>

      {/* Add dialog */}
      <Dialog open={addOpen} onOpenChange={(o) => { setAddOpen(o); if (!o) resetForm(); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Link Avatar</DialogTitle>
            <DialogDescription>
              The avatar itself is created and trained directly in HeyGen — this just links it to this
              user so it shows up in their dashboard and can sync live status from HeyGen.
            </DialogDescription>
          </DialogHeader>
          <AvatarForm
            name={name} setName={setName}
            heygenAvatarId={heygenAvatarId} setHeygenAvatarId={setHeygenAvatarId}
            enterpriseId={enterpriseId} setEnterpriseId={setEnterpriseId}
            enterpriseOptions={enterpriseOptions}
          />
          {state.error && <p className="text-sm text-destructive">{state.error}</p>}
          <DialogFooter>
            <DialogClose render={<Button variant="outline" size="sm" />}>Cancel</DialogClose>
            <Button size="sm" disabled={state.loading || name.trim().length === 0} onClick={handleAdd}>
              {state.loading ? "Linking…" : "Link Avatar"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Edit dialog */}
      <Dialog open={editing !== null} onOpenChange={(o) => { if (!o) setEditing(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Edit Avatar</DialogTitle>
          </DialogHeader>
          <AvatarForm
            name={name} setName={setName}
            heygenAvatarId={heygenAvatarId} setHeygenAvatarId={setHeygenAvatarId}
            enterpriseId={enterpriseId} setEnterpriseId={setEnterpriseId}
            enterpriseOptions={enterpriseOptions}
          />
          {state.error && <p className="text-sm text-destructive">{state.error}</p>}
          <DialogFooter>
            <DialogClose render={<Button variant="outline" size="sm" />}>Cancel</DialogClose>
            <Button size="sm" disabled={state.loading || name.trim().length === 0} onClick={handleEdit}>
              {state.loading ? "Saving…" : "Save"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Add look dialog */}
      <Dialog open={addingLookTo !== null} onOpenChange={(o) => { if (!o) setAddingLookTo(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Add Look</DialogTitle>
            <DialogDescription>
              For avatars HeyGen&apos;s own import can&apos;t see (a known gap for some newer avatars) —
              paste a specific look id from HeyGen&apos;s dashboard. It&apos;s verified against HeyGen and
              checked that it actually belongs to {addingLookTo?.name} before saving.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="look-id">HeyGen look ID</Label>
            <Input
              id="look-id"
              value={lookId}
              onChange={(e) => setLookId(e.target.value)}
              placeholder="e.g. c9151042046340a18413cef1f5701df7"
              className="font-mono text-sm"
            />
          </div>
          {lookState.error && <p className="text-sm text-destructive">{lookState.error}</p>}
          <DialogFooter>
            <DialogClose render={<Button variant="outline" size="sm" />}>Cancel</DialogClose>
            <Button size="sm" disabled={lookState.loading || lookId.trim().length === 0} onClick={handleAddLook}>
              {lookState.loading ? "Adding…" : "Add Look"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Remove confirm */}
      <Dialog open={removing !== null} onOpenChange={(o) => { if (!o) setRemoving(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Remove Avatar</DialogTitle>
            <DialogDescription>
              {removing?.name} will be unlinked from this user and no longer appear in their dashboard.
              This doesn&apos;t delete anything in HeyGen itself.
            </DialogDescription>
          </DialogHeader>
          {state.error && <p className="text-sm text-destructive">{state.error}</p>}
          <DialogFooter>
            <DialogClose render={<Button variant="outline" size="sm" />}>Cancel</DialogClose>
            <Button variant="destructive" size="sm" disabled={state.loading} onClick={handleRemove}>
              {state.loading ? "Removing…" : "Remove"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Remove look confirm */}
      <Dialog open={removingLook !== null} onOpenChange={(o) => { if (!o) setRemovingLook(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Remove Look</DialogTitle>
            <DialogDescription>
              {removingLook?.look.name} will be unlinked from this avatar and no longer selectable for
              new videos. This doesn&apos;t delete anything in HeyGen itself.
            </DialogDescription>
          </DialogHeader>
          {removeLookState.error && <p className="text-sm text-destructive">{removeLookState.error}</p>}
          <DialogFooter>
            <DialogClose render={<Button variant="outline" size="sm" />}>Cancel</DialogClose>
            <Button variant="destructive" size="sm" disabled={removeLookState.loading} onClick={handleRemoveLook}>
              {removeLookState.loading ? "Removing…" : "Remove"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

function AvatarForm({
  name, setName, heygenAvatarId, setHeygenAvatarId, enterpriseId, setEnterpriseId, enterpriseOptions,
}: {
  name: string; setName: (v: string) => void;
  heygenAvatarId: string; setHeygenAvatarId: (v: string) => void;
  enterpriseId: string; setEnterpriseId: (v: string) => void;
  enterpriseOptions: EnterpriseOption[];
}) {
  return (
    <div className="space-y-3">
      <div className="space-y-2">
        <Label htmlFor="avatar-name">Name</Label>
        <Input id="avatar-name" value={name} onChange={(e) => setName(e.target.value)} />
      </div>
      <div className="space-y-2">
        <Label htmlFor="avatar-heygen-id">HeyGen avatar ID (optional)</Label>
        <Input
          id="avatar-heygen-id"
          value={heygenAvatarId}
          onChange={(e) => setHeygenAvatarId(e.target.value)}
          placeholder="e.g. b429c9d5a9bd49a98d73bbd75d7940d5"
          className="font-mono text-sm"
        />
        <p className="text-xs text-muted-foreground">
          The avatar_id / look_id from the HeyGen dashboard. Leave blank until it&apos;s known — status
          won&apos;t sync until this is set.
        </p>
      </div>
      {enterpriseOptions.length > 0 && (
        <div className="space-y-2">
          <Label htmlFor="avatar-enterprise">Enterprise (optional)</Label>
          <Select value={enterpriseId} onValueChange={(v) => setEnterpriseId(v ?? NO_ENTERPRISE)} name="avatar-enterprise">
            <SelectTrigger id="avatar-enterprise"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value={NO_ENTERPRISE}>None — personal avatar</SelectItem>
              {enterpriseOptions.map((e) => (
                <SelectItem key={e.id} value={e.id}>{e.name}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}
    </div>
  );
}
