import {getStudentSupabase} from '../../lib/supabase';

export type SecretKeeperState =
  | {kind: 'waiting'}
  | {
      kind: 'active';
      roundId: string;
      roundStatus: 'active' | 'paused';
      roomLabel: string;
      imageUrl: string;
    }
  | {
      kind: 'ended';
      roundId: string;
      roundStatus: 'completed' | 'abandoned';
      endedAt: string;
    };

interface SecretKeeperRoomRow {
  round_id: string;
  room_id: string;
  sort_order: number;
  label: string;
  image_key: string;
}

interface SecretKeeperSeatRow {
  round_id: string;
  game_role: string;
  assignment_status: string;
  round_status: 'active' | 'paused' | 'completed' | 'abandoned';
}

interface SecretKeeperEndEvent {
  round_id: string | null;
  created_at: string;
  payload: {round_status?: string} | null;
}

export async function loadSecretKeeperState(): Promise<SecretKeeperState> {
  const supabase = getStudentSupabase();

  const {data: seat, error: seatError} = await supabase
    .from('my_seat')
    .select('round_id, game_role, assignment_status, round_status')
    .eq('game_role', 'secret_keeper')
    .eq('assignment_status', 'active')
    .maybeSingle();

  if (seatError) throw new Error(seatError.message);

  if (seat) {
    const {data: roomRows, error: roomError} = await supabase.rpc('secret_keeper_room');
    if (roomError) throw new Error(roomError.message);
    const room = (roomRows as SecretKeeperRoomRow[] | null)?.[0];

    if (room) {
      const {data: signed, error: signedError} = await supabase.storage
        .from('room-images')
        .createSignedUrl(room.image_key, 60 * 60);
      if (signedError) throw new Error(signedError.message);

      return {
        kind: 'active',
        roundId: room.round_id,
        roundStatus: seat.round_status === 'paused' ? 'paused' : 'active',
        roomLabel: room.label,
        imageUrl: signed.signedUrl,
      };
    }
  }

  const {data: endEvents, error: eventError} = await supabase
    .from('game_events')
    .select('round_id, created_at, payload')
    .eq('visibility', 'secret_keeper')
    .eq('event_type', 'secret_keeper_round_ended')
    .order('created_at', {ascending: false})
    .limit(1);

  if (eventError) throw new Error(eventError.message);

  const latest = (endEvents ?? [])[0] as SecretKeeperEndEvent | undefined;
  const status = latest?.payload?.round_status;

  if (
    latest?.round_id &&
    (status === 'completed' || status === 'abandoned')
  ) {
    return {
      kind: 'ended',
      roundId: latest.round_id,
      roundStatus: status,
      endedAt: latest.created_at,
    };
  }

  return {kind: 'waiting'};
}
