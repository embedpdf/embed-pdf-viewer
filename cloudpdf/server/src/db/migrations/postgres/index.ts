import down001 from './001_initial.down.sql';
import sql001 from './001_initial.sql';
import down002 from './002_auth.down.sql';
import sql002 from './002_auth.sql';
import down003 from './003_layer_state.down.sql';
import sql003 from './003_layer_state.sql';
import down004 from './004_weak_annotation_sessions.down.sql';
import sql004 from './004_weak_annotation_sessions.sql';
import down005 from './005_audit_log.down.sql';
import sql005 from './005_audit_log.sql';
import down006 from './006_audit_exports.down.sql';
import sql006 from './006_audit_exports.sql';
import down007 from './007_document_security.down.sql';
import sql007 from './007_document_security.sql';
import down008 from './008_pdf_password_verifications.down.sql';
import sql008 from './008_pdf_password_verifications.sql';
import down009 from './009_pdf_password_sessions.down.sql';
import sql009 from './009_pdf_password_sessions.sql';
import down010 from './010_layer_layout_version.down.sql';
import sql010 from './010_layer_layout_version.sql';
import down011 from './011_drop_page_index.down.sql';
import sql011 from './011_drop_page_index.sql';
import down012 from './012_layer_metadata_version.down.sql';
import sql012 from './012_layer_metadata_version.sql';
import down013 from './013_realtime_events.down.sql';
import sql013 from './013_realtime_events.sql';
import down014 from './014_layer_attachments_version.down.sql';
import sql014 from './014_layer_attachments_version.sql';
import down015 from './015_document_thumbnail.down.sql';
import sql015 from './015_document_thumbnail.sql';
import down016 from './016_license_runtime.down.sql';
import sql016 from './016_license_runtime.sql';
import down017 from './017_license_usage.down.sql';
import sql017 from './017_license_usage.sql';
import down018 from './018_documents_list_order.down.sql';
import sql018 from './018_documents_list_order.sql';
import down019 from './019_tenant_provenance.down.sql';
import sql019 from './019_tenant_provenance.sql';
import down020 from './020_security_events.down.sql';
import sql020 from './020_security_events.sql';
import down021 from './021_share_grants.down.sql';
import sql021 from './021_share_grants.sql';
import down022 from './022_tenant_usage.down.sql';
import sql022 from './022_tenant_usage.sql';
import down023 from './023_tenant_status.down.sql';
import sql023 from './023_tenant_status.sql';
import down024 from './024_upload_intent.down.sql';
import sql024 from './024_upload_intent.sql';
import down025 from './025_upload_kind_pull.down.sql';
import sql025 from './025_upload_kind_pull.sql';
import down026 from './026_document_imports.down.sql';
import sql026 from './026_document_imports.sql';
import down027 from './027_document_imports_source_json.down.sql';
import sql027 from './027_document_imports_source_json.sql';
import down028 from './028_engine_crash_journal.down.sql';
import sql028 from './028_engine_crash_journal.sql';
import down029 from './029_layer_annotations_version.down.sql';
import sql029 from './029_layer_annotations_version.sql';
import down030 from './030_signatures.down.sql';
import sql030 from './030_signatures.sql';
import down031 from './031_drop_weak_annotation_state.down.sql';
import sql031 from './031_drop_weak_annotation_state.sql';
import down032 from './032_object_numbers.down.sql';
import sql032 from './032_object_numbers.sql';
import down033 from './033_change_outcomes.down.sql';
import sql033 from './033_change_outcomes.sql';
import down034 from './034_forms_version.down.sql';
import sql034 from './034_forms_version.sql';
import down035 from './035_outline_version.down.sql';
import sql035 from './035_outline_version.sql';
import down036 from './036_object_numbers_by_layer_name.down.sql';
import sql036 from './036_object_numbers_by_layer_name.sql';
import down037 from './037_layer_tombstones.down.sql';
import sql037 from './037_layer_tombstones.sql';
import down038 from './038_visitor_layers.down.sql';
import sql038 from './038_visitor_layers.sql';
import down039 from './039_visitor_layer_deletion_opt_in.down.sql';
import sql039 from './039_visitor_layer_deletion_opt_in.sql';
import down040 from './040_layers_list_index.down.sql';
import sql040 from './040_layers_list_index.sql';
import down041 from './041_share_grants_archived.down.sql';
import sql041 from './041_share_grants_archived.sql';
import down042 from './042_share_visitors.down.sql';
import sql042 from './042_share_visitors.sql';
import down043 from './043_share_grants_identity.down.sql';
import sql043 from './043_share_grants_identity.sql';
import down044 from './044_versions_by_layer.down.sql';
import sql044 from './044_versions_by_layer.sql';
import down045 from './045_document_names.down.sql';
import sql045 from './045_document_names.sql';
import down046 from './046_folders.down.sql';
import sql046 from './046_folders.sql';
import down047 from './047_grants.down.sql';
import sql047 from './047_grants.sql';
import down048 from './048_upload_tokens.down.sql';
import sql048 from './048_upload_tokens.sql';
import down049 from './049_fonts_version.down.sql';
import sql049 from './049_fonts_version.sql';
import down050 from './050_tenant_features.down.sql';
import sql050 from './050_tenant_features.sql';
import down051 from './051_tenant_usage_days.down.sql';
import sql051 from './051_tenant_usage_days.sql';
import down052 from './052_contents_version.down.sql';
import sql052 from './052_contents_version.sql';
import down053 from './053_viewports_version.down.sql';
import sql053 from './053_viewports_version.sql';
import down054 from './054_pdf_password_session_permissions.down.sql';
import sql054 from './054_pdf_password_session_permissions.sql';
import down055 from './055_tenant_revocations.down.sql';
import sql055 from './055_tenant_revocations.sql';
import type { MigrationSource } from '../../migrator/runner';

/**
 * Postgres migration set, dialect-parallel to `./sqlite`. The `.sql`
 * files in this directory are the canonical, syntax-highlighted source;
 * tsup's text loader inlines them at bundle time (see the SQLite
 * index for the same pattern + sql.d.ts shim).
 *
 * The repo conformance test (`test/_helpers/db-conformance.ts`)
 * asserts that both this set and the SQLite set produce repos that
 * pass the exact same behavioural suite — proving the abstraction is
 * real.
 */
export const postgresMigrations: ReadonlyArray<MigrationSource> = [
  { version: '001', name: '001_initial.sql', sql: sql001, down: down001 },
  { version: '002', name: '002_auth.sql', sql: sql002, down: down002 },
  { version: '003', name: '003_layer_state.sql', sql: sql003, down: down003 },
  { version: '004', name: '004_weak_annotation_sessions.sql', sql: sql004, down: down004 },
  { version: '005', name: '005_audit_log.sql', sql: sql005, down: down005 },
  { version: '006', name: '006_audit_exports.sql', sql: sql006, down: down006 },
  { version: '007', name: '007_document_security.sql', sql: sql007, down: down007 },
  { version: '008', name: '008_pdf_password_verifications.sql', sql: sql008, down: down008 },
  { version: '009', name: '009_pdf_password_sessions.sql', sql: sql009, down: down009 },
  { version: '010', name: '010_layer_layout_version.sql', sql: sql010, down: down010 },
  { version: '011', name: '011_drop_page_index.sql', sql: sql011, down: down011 },
  { version: '012', name: '012_layer_metadata_version.sql', sql: sql012, down: down012 },
  { version: '013', name: '013_realtime_events.sql', sql: sql013, down: down013 },
  { version: '014', name: '014_layer_attachments_version.sql', sql: sql014, down: down014 },
  { version: '015', name: '015_document_thumbnail.sql', sql: sql015, down: down015 },
  { version: '016', name: '016_license_runtime.sql', sql: sql016, down: down016 },
  { version: '017', name: '017_license_usage.sql', sql: sql017, down: down017 },
  { version: '018', name: '018_documents_list_order.sql', sql: sql018, down: down018 },
  { version: '019', name: '019_tenant_provenance.sql', sql: sql019, down: down019 },
  { version: '020', name: '020_security_events.sql', sql: sql020, down: down020 },
  { version: '021', name: '021_share_grants.sql', sql: sql021, down: down021 },
  { version: '022', name: '022_tenant_usage.sql', sql: sql022, down: down022 },
  { version: '023', name: '023_tenant_status.sql', sql: sql023, down: down023 },
  { version: '024', name: '024_upload_intent.sql', sql: sql024, down: down024 },
  { version: '025', name: '025_upload_kind_pull.sql', sql: sql025, down: down025 },
  { version: '026', name: '026_document_imports.sql', sql: sql026, down: down026 },
  { version: '027', name: '027_document_imports_source_json.sql', sql: sql027, down: down027 },
  { version: '028', name: '028_engine_crash_journal.sql', sql: sql028, down: down028 },
  { version: '029', name: '029_layer_annotations_version.sql', sql: sql029, down: down029 },
  { version: '030', name: '030_signatures.sql', sql: sql030, down: down030 },
  {
    version: '031',
    name: '031_drop_weak_annotation_state.sql',
    sql: sql031,
    down: down031,
  },
  {
    version: '032',
    name: '032_object_numbers.sql',
    sql: sql032,
    down: down032,
  },
  {
    version: '033',
    name: '033_change_outcomes.sql',
    sql: sql033,
    down: down033,
  },
  {
    version: '034',
    name: '034_forms_version.sql',
    sql: sql034,
    down: down034,
  },
  {
    version: '035',
    name: '035_outline_version.sql',
    sql: sql035,
    down: down035,
  },
  {
    version: '036',
    name: '036_object_numbers_by_layer_name.sql',
    sql: sql036,
    down: down036,
  },
  {
    version: '037',
    name: '037_layer_tombstones.sql',
    sql: sql037,
    down: down037,
  },
  {
    version: '038',
    name: '038_visitor_layers.sql',
    sql: sql038,
    down: down038,
  },
  {
    version: '039',
    name: '039_visitor_layer_deletion_opt_in.sql',
    sql: sql039,
    down: down039,
  },
  {
    version: '040',
    name: '040_layers_list_index.sql',
    sql: sql040,
    down: down040,
  },
  {
    version: '041',
    name: '041_share_grants_archived.sql',
    sql: sql041,
    down: down041,
  },
  {
    version: '042',
    name: '042_share_visitors.sql',
    sql: sql042,
    down: down042,
  },
  {
    version: '043',
    name: '043_share_grants_identity.sql',
    sql: sql043,
    down: down043,
  },
  {
    version: '044',
    name: '044_versions_by_layer.sql',
    sql: sql044,
    down: down044,
  },
  {
    version: '045',
    name: '045_document_names.sql',
    sql: sql045,
    down: down045,
  },
  {
    version: '046',
    name: '046_folders.sql',
    sql: sql046,
    down: down046,
  },
  {
    version: '047',
    name: '047_grants.sql',
    sql: sql047,
    down: down047,
  },
  {
    version: '048',
    name: '048_upload_tokens.sql',
    sql: sql048,
    down: down048,
  },
  {
    version: '049',
    name: '049_fonts_version.sql',
    sql: sql049,
    down: down049,
  },
  {
    version: '050',
    name: '050_tenant_features.sql',
    sql: sql050,
    down: down050,
  },
  {
    version: '051',
    name: '051_tenant_usage_days.sql',
    sql: sql051,
    down: down051,
  },
  {
    version: '052',
    name: '052_contents_version.sql',
    sql: sql052,
    down: down052,
  },
  {
    version: '053',
    name: '053_viewports_version.sql',
    sql: sql053,
    down: down053,
  },
  {
    version: '054',
    name: '054_pdf_password_session_permissions.sql',
    sql: sql054,
    down: down054,
  },
  {
    version: '055',
    name: '055_tenant_revocations.sql',
    sql: sql055,
    down: down055,
  },
];
