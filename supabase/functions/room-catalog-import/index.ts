import { unzipSync } from 'npm:fflate@0.8.2';
import { getCorsHeaders, jsonResponse } from '../_shared/cors.ts';
import { authenticateTeacher, createSupabaseAdmin } from '../_shared/supabase.ts';

const DROPBOX_FOLDER_DOWNLOAD_URL =
  'https://www.dropbox.com/scl/fo/0mxn309b7uf1shhxzts2m/AMHnz8u_iu8Idbb1gLAcu1g?rlkey=00y2qdjq6ed2xrlzt5qm4921d&dl=1';
const BUCKET = 'room-images';
const MAX_ARCHIVE_BYTES = 20 * 1024 * 1024;
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const MAX_TOTAL_IMAGE_BYTES = 60 * 1024 * 1024;

function validImage(bytes: Uint8Array, ext: string): boolean {
  if (ext === 'jpg' || ext === 'jpeg') {
    return bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  }
  if (ext === 'png') {
    return bytes.length > 8 &&
      bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
  }
  if (ext === 'webp') {
    return bytes.length > 12 &&
      String.fromCharCode(...bytes.slice(0, 4)) === 'RIFF' &&
      String.fromCharCode(...bytes.slice(8, 12)) === 'WEBP';
  }
  return false;
}

function mimeFor(ext: string): string {
  if (ext === 'jpg' || ext === 'jpeg') return 'image/jpeg';
  if (ext === 'png') return 'image/png';
  return 'image/webp';
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: getCorsHeaders(req) });
  }
  if (req.method !== 'POST') {
    return jsonResponse(req, { error: 'Method not allowed.' }, 405);
  }

  try {
    const admin = createSupabaseAdmin();
    const auth = await authenticateTeacher(req, admin);
    if (!auth) {
      return jsonResponse(req, { error: 'Teacher sign-in required.' }, 401);
    }

    const { data: profile, error: profileError } = await admin
      .from('profiles')
      .select('id')
      .eq('id', auth.user.id)
      .maybeSingle();
    if (profileError) throw profileError;
    if (!profile) {
      return jsonResponse(req, { error: 'Teacher profile not found.' }, 403);
    }

    const { data: existingRooms, error: roomsError } = await admin
      .from('room_catalog')
      .select('id, sort_order, image_key, label')
      .order('sort_order', { ascending: true });
    if (roomsError) throw roomsError;

    if ((existingRooms ?? []).length === 10) {
      return jsonResponse(req, { imported: 0, already_imported: true, count: 10 });
    }
    if ((existingRooms ?? []).length !== 0) {
      return jsonResponse(req, {
        error: 'The room catalogue is partially populated. No files were changed; please review it first.',
      }, 409);
    }

    const archiveResponse = await fetch(DROPBOX_FOLDER_DOWNLOAD_URL, {
      redirect: 'follow',
      signal: AbortSignal.timeout(45_000),
    });
    if (!archiveResponse.ok) {
      return jsonResponse(req, { error: `Dropbox download failed (${archiveResponse.status}).` }, 502);
    }

    const declaredSize = Number(archiveResponse.headers.get('content-length') ?? '0');
    if (declaredSize > MAX_ARCHIVE_BYTES) {
      return jsonResponse(req, { error: 'The Dropbox archive is larger than the allowed limit.' }, 413);
    }

    const archive = new Uint8Array(await archiveResponse.arrayBuffer());
    if (archive.length > MAX_ARCHIVE_BYTES ||
        archive.length < 4 ||
        archive[0] !== 0x50 ||
        archive[1] !== 0x4b) {
      return jsonResponse(req, { error: 'Dropbox did not return a valid ZIP archive.' }, 422);
    }

    const unzipped = unzipSync(archive);
    const imageFiles = Object.entries(unzipped)
      .filter(([path, bytes]) => {
        if (!bytes.length || path.endsWith('/') || path.split('/').some((part) => part.startsWith('.'))) {
          return false;
        }
        return /\.(jpe?g|png|webp)$/i.test(path);
      })
      .map(([path, bytes]) => {
        const filename = path.split('/').pop() ?? path;
        const ext = filename.split('.').pop()?.toLowerCase() ?? '';
        return { filename, ext, bytes };
      })
      .sort((left, right) =>
        left.filename.localeCompare(right.filename, 'en', { numeric: true, sensitivity: 'base' })
      );

    if (imageFiles.length !== 10) {
      return jsonResponse(req, {
        error: `Expected exactly 10 room images in Dropbox; found ${imageFiles.length}. No images were uploaded.`,
      }, 422);
    }

    let totalBytes = 0;
    for (const file of imageFiles) {
      totalBytes += file.bytes.length;
      if (file.bytes.length > MAX_IMAGE_BYTES || !validImage(file.bytes, file.ext)) {
        return jsonResponse(req, {
          error: `The file "${file.filename}" is not a supported, valid image or exceeds 10 MB.`,
        }, 422);
      }
    }
    if (totalBytes > MAX_TOTAL_IMAGE_BYTES) {
      return jsonResponse(req, { error: 'The combined room images exceed the allowed size.' }, 413);
    }

    const uploadedKeys: string[] = [];
    try {
      const catalogRows = [];
      for (let index = 0; index < imageFiles.length; index += 1) {
        const file = imageFiles[index];
        const key = `rooms/room-${String(index + 1).padStart(2, '0')}.${file.ext}`;
        const data = file.bytes.slice().buffer as ArrayBuffer;
        const { error: uploadError } = await admin.storage
          .from(BUCKET)
          .upload(key, data, { contentType: mimeFor(file.ext), upsert: false, cacheControl: '3600' });
        if (uploadError) throw uploadError;
        uploadedKeys.push(key);
        catalogRows.push({
          id: crypto.randomUUID(),
          sort_order: index + 1,
          image_key: key,
          label: `Room ${index + 1}`,
        });
      }

      const { error: insertError } = await admin.from('room_catalog').insert(catalogRows);
      if (insertError) throw insertError;
    } catch (error) {
      if (uploadedKeys.length) {
        await admin.storage.from(BUCKET).remove(uploadedKeys).catch(() => undefined);
      }
      throw error;
    }

    return jsonResponse(req, { imported: 10, already_imported: false, count: 10 });
  } catch (error) {
    console.error('room-catalog-import failed', error);
    return jsonResponse(req, { error: 'Unable to import room images. Check the Dropbox folder and try again.' }, 500);
  }
});
