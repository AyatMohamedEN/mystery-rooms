import {getStudentSupabase} from '../../lib/supabase';
import {buildVocabularyGuide} from './vocabularyGuide';

export interface DetectiveRoom {
  roomId: string;
  sortOrder: number;
  label: string;
  imageUrl: string;
  isEliminated: boolean;
}

export interface DetectiveGuess {
  attemptNumber: number;
  selectedRoomId: string;
  isCorrect: boolean;
}

export interface DetectiveState {
  roundId: string;
  role: 'detective' | 'secret_keeper';
  roundStatus: 'active' | 'paused' | 'completed' | 'abandoned';
  rooms: DetectiveRoom[];
  vocabularyItems: string[];
  guesses: DetectiveGuess[];
  outcome: 'detective_won' | 'detective_lost' | null;
}

export interface FinalGuessResult {
  attempt_number: number;
  is_correct: boolean;
  attempts_remaining: number;
  round_completed: boolean;
  outcome: 'detective_won' | 'detective_lost' | null;
}

export async function loadDetectiveState(): Promise<DetectiveState | null> {
  const supabase = getStudentSupabase();
  const {data: seat, error: seatError} = await supabase
    .from('my_seat')
    .select('round_id, game_role, assignment_status, round_status')
    .eq('assignment_status', 'active')
    .maybeSingle();

  if (seatError) throw new Error(seatError.message);
  if (!seat) return null;

  if (seat.game_role !== 'detective') {
    return {
      roundId: seat.round_id,
      role: 'secret_keeper',
      roundStatus: seat.round_status,
      rooms: [],
      vocabularyItems: [],
      guesses: [],
      outcome: null,
    };
  }

  const {data: boardRows, error: boardError} = await supabase
    .from('detective_room_board')
    .select('room_id, sort_order, label, image_key, is_eliminated')
    .order('sort_order', {ascending: true});
  if (boardError) throw new Error(boardError.message);

  const rooms = await Promise.all((boardRows ?? []).map(async (room) => {
    const {data: signed, error: signedError} = await supabase.storage
      .from('room-images')
      .createSignedUrl(room.image_key, 60 * 60);
    if (signedError) throw new Error(signedError.message);
    return {
      roomId: room.room_id,
      sortOrder: room.sort_order,
      label: room.label,
      imageUrl: signed.signedUrl,
      isEliminated: Boolean(room.is_eliminated),
    } satisfies DetectiveRoom;
  }));

  const {data: contentsRows, error: contentsError} = await supabase
    .from('room_catalog')
    .select('contents')
    .order('sort_order', {ascending: true});
  if (contentsError) throw new Error(contentsError.message);

  const vocabularyItems = buildVocabularyGuide(
    (contentsRows ?? []).map((room) => Array.isArray(room.contents) ? room.contents as string[] : []),
  );

  const {data: guessRows, error: guessesError} = await supabase
    .from('detective_result')
    .select('attempt_number, selected_room_id, is_correct, outcome')
    .eq('round_id', seat.round_id)
    .order('attempt_number', {ascending: true});
  if (guessesError) throw new Error(guessesError.message);

  const guesses = (guessRows ?? []).map((guess) => ({
    attemptNumber: guess.attempt_number,
    selectedRoomId: guess.selected_room_id,
    isCorrect: guess.is_correct,
  }));

  return {
    roundId: seat.round_id,
    role: 'detective',
    roundStatus: seat.round_status,
    rooms,
    vocabularyItems,
    guesses,
    outcome: guessRows?.find((guess) => guess.outcome)?.outcome ?? null,
  };
}

export async function eliminateDetectiveRoom(roundId: string, roomId: string): Promise<void> {
  const {error} = await getStudentSupabase().rpc('eliminate_room', {
    p_round_id: roundId,
    p_room_id: roomId,
    p_request_id: crypto.randomUUID(),
  });
  if (error) throw new Error(error.message);
}

export async function undoDetectiveElimination(roundId: string, roomId: string): Promise<void> {
  const {error} = await getStudentSupabase().rpc('undo_elimination', {
    p_round_id: roundId,
    p_room_id: roomId,
  });
  if (error) throw new Error(error.message);
}

export async function submitDetectiveFinalGuess(
  roundId: string,
  roomId: string,
): Promise<FinalGuessResult> {
  const {data, error} = await getStudentSupabase().rpc('submit_final_guess', {
    p_round_id: roundId,
    p_room_id: roomId,
  });
  if (error) throw new Error(error.message);
  return data as FinalGuessResult;
}
