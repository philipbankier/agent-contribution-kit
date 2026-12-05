import { writeFile, mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import { assertRecord, canonicalJson, type ReferenceEntryV1, type ProjectV1 } from '../contracts/index.js';
import { GitHubClient } from '../github/index.js';
import { resolveWithin, readBounded } from '../shared/io.js';
import { fail } from '../site/safety.js';
/** Imports an explicitly limited reference record; it never creates an admission report or receipt. */
export async function importReference(client: GitHubClient, options: {
    directory: string;
    project: ProjectV1;
    record: ReferenceEntryV1;
}): Promise<{
    path: string;
    kind: 'legacy_reference';
    admission: 'not_applicable';
    reused: boolean;
}> {
    assertRecord('project', options.project);
    assertRecord('reference-entry', options.record);
    const repo = await client.repository(options.project.repository), user = await client.user();
    if (await client.permission(repo.full_name, user.login) !== 'write' || user.login.toLowerCase() !== options.record.imported_by.toLowerCase())
        fail('REFERENCE_PERMISSION', 'Reference imports require the named creator’s current repository write permission.', 4);
    const path = await resolveWithin(options.directory, `references/${options.record.id}.json`, true), bytes = Buffer.from(canonicalJson(options.record));
    await mkdir(dirname(path), { recursive: true, mode: 0o755 });
    await resolveWithin(options.directory, `references/${options.record.id}.json`, true);
    try {
        await writeFile(path, bytes, { flag: 'wx', mode: 0o644 });
        return { path, kind: 'legacy_reference', admission: 'not_applicable', reused: false };
    }
    catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST')
            throw error;
        if (!(await readBounded(path, 1024 * 1024)).equals(bytes))
            fail('REFERENCE_CONFLICT', 'An existing reference has different bytes; use a new reference ID.', 7);
        return { path, kind: 'legacy_reference', admission: 'not_applicable', reused: true };
    }
}
