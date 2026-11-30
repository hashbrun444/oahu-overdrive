CREATE TABLE scores (
  attempt TEXT PRIMARY KEY NOT NULL,
  day TEXT NOT NULL,
  version INTEGER NOT NULL,
  racer TEXT NOT NULL,
  name TEXT NOT NULL,
  distance INTEGER NOT NULL CHECK (distance >= 0),
  submitted_at INTEGER NOT NULL
);

CREATE INDEX scores_day_racer ON scores (day, version, racer, distance DESC, submitted_at, attempt);

CREATE TABLE attempt_limits (
  source TEXT NOT NULL,
  minute INTEGER NOT NULL,
  hits INTEGER NOT NULL CHECK (hits > 0),
  PRIMARY KEY (source, minute)
);
