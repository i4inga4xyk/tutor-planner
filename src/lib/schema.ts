// Each entry is one migration (a list of statements). Never edit a shipped migration —
// append a new one instead. The applied version is stored in PRAGMA user_version.
//
// Conventions:
// - lesson times are local wall-clock strings 'YYYY-MM-DDTHH:mm' (single-timezone app)
// - dates are 'YYYY-MM-DD'; money is integer cents; booleans are 0/1
// - updated_at is an ISO UTC timestamp, used for "latest change wins" with Google Calendar
export const MIGRATIONS: string[][] = [
  [
    `CREATE TABLE students (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      display_name TEXT NOT NULL,
      full_name TEXT NOT NULL DEFAULT '',
      color TEXT NOT NULL,
      price_cents INTEGER NOT NULL,
      duration_min INTEGER NOT NULL DEFAULT 60,
      pay_method TEXT NOT NULL DEFAULT 'card',
      due_after INTEGER NOT NULL DEFAULT 8,
      meet_link TEXT NOT NULL DEFAULT '',
      contact TEXT NOT NULL DEFAULT '',
      about TEXT NOT NULL DEFAULT '',
      archived INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    )`,
    `CREATE TABLE groups (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      color TEXT NOT NULL,
      price_cents INTEGER NOT NULL,
      duration_min INTEGER NOT NULL DEFAULT 60,
      meet_link TEXT NOT NULL DEFAULT '',
      archived INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    )`,
    `CREATE TABLE group_members (
      group_id INTEGER NOT NULL,
      student_id INTEGER NOT NULL,
      PRIMARY KEY (group_id, student_id)
    )`,
    `CREATE TABLE series (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      student_id INTEGER,
      group_id INTEGER,
      weekday INTEGER NOT NULL,
      start_time TEXT NOT NULL,
      duration_min INTEGER NOT NULL,
      price_cents INTEGER NOT NULL,
      every_weeks INTEGER NOT NULL DEFAULT 1,
      start_date TEXT NOT NULL,
      end_date TEXT,
      generated_until TEXT NOT NULL
    )`,
    `CREATE TABLE lessons (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      student_id INTEGER,
      group_id INTEGER,
      series_id INTEGER,
      start TEXT NOT NULL,
      duration_min INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'scheduled',
      moved_from TEXT,
      move_reason TEXT NOT NULL DEFAULT '',
      cancel_reason TEXT NOT NULL DEFAULT '',
      to_reschedule INTEGER NOT NULL DEFAULT 0,
      note_done TEXT NOT NULL DEFAULT '',
      note_homework TEXT NOT NULL DEFAULT '',
      gcal_id TEXT,
      gcal_etag TEXT,
      dirty INTEGER NOT NULL DEFAULT 1,
      updated_at TEXT NOT NULL
    )`,
    `CREATE INDEX lessons_start ON lessons(start)`,
    `CREATE INDEX lessons_student ON lessons(student_id, start)`,
    `CREATE INDEX lessons_group ON lessons(group_id, start)`,
    `CREATE TABLE attendees (
      lesson_id INTEGER NOT NULL,
      student_id INTEGER NOT NULL,
      price_cents INTEGER NOT NULL,
      present INTEGER NOT NULL DEFAULT 1,
      PRIMARY KEY (lesson_id, student_id)
    )`,
    `CREATE INDEX attendees_student ON attendees(student_id)`,
    `CREATE TABLE payments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      student_id INTEGER NOT NULL,
      amount_cents INTEGER NOT NULL,
      paid_on TEXT NOT NULL,
      method TEXT NOT NULL,
      receipt_sent INTEGER NOT NULL DEFAULT 0,
      note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    )`,
    `CREATE INDEX payments_student ON payments(student_id, paid_on)`,
    // Google Calendar events that must be deleted on the next sync (lesson deleted or cancelled).
    `CREATE TABLE gcal_deletions (gcal_id TEXT PRIMARY KEY)`,
    `CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)`,
  ],
];
