import {useCallback, useEffect, useState} from 'react';
import {RefreshCw} from 'lucide-react';
import {useAuth} from '../../app/AuthContext';
import {Link} from '../../app/router';
import {ROUTES} from '../../app/routes';
import {IllustratedFrame} from '../../components/IllustratedFrame';
import {ScreenShell} from '../../components/ScreenShell';
import {getTeacherSupabase, isSupabaseConfigured} from '../../lib/supabase';

interface RoomRow {
  id: string;
  sort_order: number;
  image_key: string;
  label: string;
  contents: string[];
  imageUrl: string | null;
  draft: string;
  saving: boolean;
  saved: boolean;
}

export function RoomContentPage() {
  const {teacherProfile, teacherLoading} = useAuth();
  const [rooms, setRooms] = useState<RoomRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadRooms = useCallback(async () => {
    if (!teacherProfile || !isSupabaseConfigured) return;
    setLoading(true);
    setError(null);
    try {
      const supabase = getTeacherSupabase();
      const {data, error: queryError} = await supabase
        .from('room_catalog')
        .select('id, sort_order, image_key, label, contents')
        .order('sort_order', {ascending: true});
      if (queryError) throw queryError;

      const mapped = await Promise.all((data ?? []).map(async (room) => {
        const {data: signed, error: imageError} = await supabase.storage
          .from('room-images')
          .createSignedUrl(room.image_key, 60 * 60);
        return {
          ...room,
          contents: Array.isArray(room.contents) ? room.contents as string[] : [],
          imageUrl: imageError ? null : signed?.signedUrl ?? null,
          draft: (Array.isArray(room.contents) ? room.contents as string[] : []).join('\n'),
          saving: false,
          saved: false,
        } satisfies RoomRow;
      }));
      setRooms(mapped);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load the room library.');
    } finally {
      setLoading(false);
    }
  }, [teacherProfile]);

  useEffect(() => {
    loadRooms().catch(() => undefined);
  }, [loadRooms]);

  function updateDraft(id: string, draft: string) {
    setRooms((current) => current.map((room) => room.id === id
      ? {...room, draft, saved: false}
      : room));
  }

  async function saveRoom(room: RoomRow) {
    setRooms((current) => current.map((item) => item.id === room.id
      ? {...item, saving: true, saved: false}
      : item));
    setError(null);
    const contents = Array.from(new Set(
      room.draft.split('\n').map((item) => item.trim()).filter(Boolean),
    ));
    try {
      const {error: updateError} = await getTeacherSupabase()
        .from('room_catalog')
        .update({contents})
        .eq('id', room.id);
      if (updateError) throw updateError;
      setRooms((current) => current.map((item) => item.id === room.id
        ? {...item, contents, draft: contents.join('\n'), saving: false, saved: true}
        : item));
    } catch (err) {
      setRooms((current) => current.map((item) => item.id === room.id
        ? {...item, saving: false}
        : item));
      setError(err instanceof Error ? err.message : 'Unable to save room content.');
    }
  }

  return (
    <ScreenShell
      audience="Teacher"
      title="Room Content"
      purpose="Manage the permanent vocabulary list of visible objects in each room. Every session shares this saved library."
      moduleName="rooms"
    >
      {!isSupabaseConfigured ? (
        <p className="rounded-xl border border-[#FCD34D] bg-[#FEF3C7] p-5 text-sm text-[#78350F]">
          Supabase is not configured.
        </p>
      ) : teacherLoading ? (
        <p className="rounded-2xl border border-[#D6E2F5] bg-white p-5 text-sm text-[#475569]">Checking teacher sign-in…</p>
      ) : !teacherProfile ? (
        <div className="rounded-2xl border border-[#D6E2F5] bg-white p-6">
          <h2 className="text-lg font-bold text-[#152238]">Teacher sign-in required</h2>
          <p className="mt-2 text-sm text-[#475569]">Only the teacher can edit the permanent room content library.</p>
          <Link to={ROUTES.teacherSignIn} className="mt-4 inline-flex min-h-11 items-center rounded-xl bg-[#2563EB] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#1D4ED8]">Go to Sign In</Link>
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-[#D6E2F5] bg-white p-6">
            <div>
              <h2 className="text-lg font-bold text-[#152238]">Permanent Room Library</h2>
              <p className="mt-1 text-sm text-[#475569]">Write one object per line, for example: sofa, lamp, window, plant.</p>
            </div>
            <button
              type="button"
              onClick={() => loadRooms()}
              disabled={loading}
              className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-[#CBD5E1] bg-white px-4 py-2 text-sm font-semibold text-[#334155] transition-colors duration-150 hover:border-[#2563EB] hover:text-[#2563EB] disabled:opacity-50 whitespace-nowrap"
            >
              <RefreshCw className="h-4 w-4" aria-hidden="true" />
              Refresh
            </button>
          </div>

          {error ? <p role="alert" className="rounded-xl border border-[#FECDD3] bg-[#FFF1F2] p-4 text-sm font-semibold text-[#9F1239]">{error}</p> : null}

          {loading ? (
            <p className="text-sm font-medium text-[#475569]">Loading saved rooms…</p>
          ) : rooms.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-[#CBD5E1] bg-white p-8 text-center">
              <h3 className="text-lg font-bold text-[#152238]">No room images have been imported yet</h3>
              <p className="mt-2 text-sm text-[#475569]">Import the ten images once from the Room Image Library section on the Teacher Dashboard. They will then stay available for all sessions.</p>
              <Link to={ROUTES.teacherDashboard} className="mt-5 inline-flex min-h-11 items-center rounded-xl bg-[#2563EB] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#1D4ED8]">Open Teacher Dashboard</Link>
            </div>
          ) : (
            <div className="grid gap-6 md:grid-cols-2">
              {rooms.map((room) => (
                <article key={room.id} className="overflow-hidden rounded-2xl border border-[#D6E2F5] bg-white">
                  <div className="aspect-[4/3] bg-[#F8FAFF] p-2">
                    <IllustratedFrame
                      src={room.imageUrl}
                      alt={room.label}
                      fallbackTitle="Image preview unavailable"
                      className="h-full w-full"
                      imgClassName="h-full w-full object-contain"
                    />
                  </div>
                  <div className="space-y-3 border-t border-[#E4ECF9] p-5">
                    <div className="flex items-center justify-between gap-3">
                      <h3 className="text-base font-bold text-[#152238]">{room.label}</h3>
                      <span className="font-mono text-xs font-semibold tabular-nums text-[#64748B]">Image {room.sort_order} of 10</span>
                    </div>
                    <label className="block text-sm font-semibold text-[#334155]" htmlFor={`room-content-${room.id}`}>
                      Objects in this picture
                    </label>
                    <textarea
                      id={`room-content-${room.id}`}
                      value={room.draft}
                      onChange={(event) => updateDraft(room.id, event.target.value)}
                      rows={5}
                      placeholder={'Sofa\nLamp\nWindow\nPlant'}
                      className="w-full rounded-xl border border-[#CBD5E1] bg-[#F8FAFF] px-3.5 py-2.5 text-sm text-[#152238] outline-none focus:border-[#2563EB] focus:bg-white"
                    />
                    <div className="flex items-center justify-between gap-3">
                      <span role="status" className="text-xs font-semibold text-[#059669]">{room.saved ? 'Saved permanently' : ' '}</span>
                      <button
                        type="button"
                        onClick={() => saveRoom(room)}
                        disabled={room.saving}
                        className="min-h-11 rounded-xl bg-[#2563EB] px-5 py-2 text-sm font-semibold text-white transition-colors duration-150 hover:bg-[#1D4ED8] disabled:opacity-50 whitespace-nowrap"
                      >
                        {room.saving ? 'Saving…' : 'Save Content'}
                      </button>
                    </div>
                  </div>
                </article>
              ))}
            </div>
          )}
        </>
      )}
    </ScreenShell>
  );
}
