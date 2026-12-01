import {useCallback, useEffect, useState} from 'react';
import {useAuth} from '../../app/AuthContext';
import {ROUTES} from '../../app/routes';
import {Link} from '../../app/router';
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
      purpose="Manage the permanent list of visible objects in each room. This library is shared by every classroom session and does not reset when a new session is created."
      moduleName="rooms"
    >
      {!isSupabaseConfigured ? (
        <p className="rounded-xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-900">
          Supabase is not configured.
        </p>
      ) : teacherLoading ? (
        <p className="rounded-xl border border-slate-200 bg-white p-5 text-sm text-slate-600">Checking teacher sign-in…</p>
      ) : !teacherProfile ? (
        <div className="rounded-xl border border-slate-200 bg-white p-6">
          <h2 className="font-semibold text-slate-900">Teacher sign-in required</h2>
          <p className="mt-2 text-sm text-slate-600">Only the teacher can edit the permanent room content library.</p>
          <Link to={ROUTES.teacherSignIn} className="mt-4 inline-block rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white">Go to Sign In</Link>
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-5">
            <div>
              <h2 className="font-semibold text-slate-900">Permanent room library</h2>
              <p className="mt-1 text-sm text-slate-600">Write one object per line, for example: sofa, lamp, window, plant.</p>
            </div>
            <button type="button" onClick={() => loadRooms()} disabled={loading} className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium text-slate-700 disabled:opacity-50">
              Refresh
            </button>
          </div>
          {error ? <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</p> : null}
          {loading ? (
            <p className="text-sm text-slate-600">Loading saved rooms…</p>
          ) : rooms.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center">
              <h3 className="font-semibold text-slate-900">No room images have been imported yet</h3>
              <p className="mt-2 text-sm text-slate-600">Import the ten images once from the Room Image Library section on the Teacher Dashboard. They will then stay available for all sessions.</p>
              <Link to={ROUTES.teacherDashboard} className="mt-4 inline-block rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white">Open Teacher Dashboard</Link>
            </div>
          ) : (
            <div className="grid gap-5 md:grid-cols-2">
              {rooms.map((room) => (
                <article key={room.id} className="overflow-hidden rounded-xl border border-slate-200 bg-white">
                  <div className="aspect-[4/3] bg-slate-100">
                    {room.imageUrl ? (
                      <img src={room.imageUrl} alt={room.label} className="h-full w-full object-contain" />
                    ) : (
                      <div className="flex h-full items-center justify-center text-sm text-slate-500">Image preview unavailable</div>
                    )}
                  </div>
                  <div className="space-y-3 p-5">
                    <div className="flex items-center justify-between gap-3">
                      <h3 className="font-semibold text-slate-900">{room.label}</h3>
                      <span className="text-xs text-slate-500">Image {room.sort_order} of 10</span>
                    </div>
                    <label className="block text-sm font-medium text-slate-700" htmlFor={`room-content-${room.id}`}>
                      Objects in this picture
                    </label>
                    <textarea
                      id={`room-content-${room.id}`}
                      value={room.draft}
                      onChange={(event) => updateDraft(room.id, event.target.value)}
                      rows={5}
                      placeholder={'Sofa\nLamp\nWindow\nPlant'}
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 outline-none focus:border-slate-600"
                    />
                    <div className="flex items-center justify-between gap-3">
                      <span role="status" className="text-xs text-emerald-700">{room.saved ? 'Saved permanently' : ' '}</span>
                      <button
                        type="button"
                        onClick={() => saveRoom(room)}
                        disabled={room.saving}
                        className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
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
