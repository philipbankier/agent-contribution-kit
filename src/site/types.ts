import type { ProjectV1, TaskV1, Submission, ValidationReport, AcceptanceReceipt, EvaluationV1, ReferenceEntryV1 } from '../contracts/index.js';
export interface ToolchainPin {
    repository: string;
    tag: string;
    asset: string;
    sha256: string;
}
export interface PublicTask {
    definition: TaskV1;
    seed: string;
    recommendation?: string;
    setup_minutes?: number;
}
export interface PublicDownload {
    artifact_id: string;
    name: string;
    media_type: string;
    sha256: string;
    size_bytes: number;
    availability: 'available' | 'unavailable';
    parts: {
        index: number;
        size_bytes: number;
        sha256: string;
        url: string | null;
    }[];
}
export interface PublishedMedia {
    artifact_id: string;
    sha256: string;
    path: string;
    kind: 'image' | 'video';
    placement: 'result' | 'before' | 'after';
    caption: string;
    derivation?: {
        kind: 'svg-to-png';
        source_sha256: string;
        renderer: 'resvg-wasm-2.6.2';
        width: number;
        height: number;
    };
}
export interface PublicRun {
    submission: Submission;
    task: TaskV1;
    report: ValidationReport;
    receipt: AcceptanceReceipt;
    evaluations: EvaluationV1[];
    unverified_evaluations?: { record: EvaluationV1; reason: 'proof_unavailable' }[];
    downloads: PublicDownload[];
    media: PublishedMedia[];
}
export interface PublicSiteInput {
    project: ProjectV1;
    tasks: PublicTask[];
    toolchain: ToolchainPin;
    runs: PublicRun[];
    references: ReferenceEntryV1[];
    reference_downloads?: Record<string, PublicDownload[]>;
    generated_at: string;
}
export interface MediaSelection {
    run_id: string;
    artifact_id: string;
    kind: 'image' | 'video';
    placement: 'result' | 'before' | 'after';
    caption: string;
    approved_for_publication: true;
    /** Explicitly opt in to rendering the accepted SVG as an offline PNG. */
    render?: 'svg-to-png';
}
export interface SiteResult {
    directory: string;
    index_path: string;
    results_path: string;
    accepted_runs: number;
    eligible_runs: number;
    reference_entries: number;
}
