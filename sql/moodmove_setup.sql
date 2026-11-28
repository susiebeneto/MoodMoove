-- MoodMove database: 5 tables + official workouts.

DROP DATABASE IF EXISTS moodmove;
CREATE DATABASE moodmove;
USE moodmove;

CREATE TABLE users (
  id INT AUTO_INCREMENT PRIMARY KEY,
  username VARCHAR(50) NOT NULL UNIQUE,
  email VARCHAR(100) NOT NULL UNIQUE,
  password_hash VARCHAR(255) NOT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE workout_types (
  id INT AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(30) NOT NULL UNIQUE
);

CREATE TABLE workouts (
  id INT AUTO_INCREMENT PRIMARY KEY,
  title VARCHAR(100) NOT NULL,
  description TEXT,
  type_id INT NOT NULL,
  duration_min INT,
  intensity TINYINT NOT NULL,
  created_by INT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (type_id) REFERENCES workout_types(id),
  FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL,
  CHECK (intensity BETWEEN 1 AND 5)
);

CREATE TABLE swipes (
  id INT AUTO_INCREMENT PRIMARY KEY,
  user_id INT NOT NULL,
  workout_id INT NOT NULL,
  action ENUM('like','skip') NOT NULL,
  swiped_on DATE NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (workout_id) REFERENCES workouts(id) ON DELETE CASCADE,
  UNIQUE (user_id, workout_id, swiped_on)
);

CREATE TABLE workout_logs (
  id INT AUTO_INCREMENT PRIMARY KEY,
  user_id INT NOT NULL,
  workout_id INT NULL,
  title VARCHAR(100) NOT NULL,
  type_id INT NOT NULL,
  log_date DATE NOT NULL,
  duration_min INT,
  intensity TINYINT NOT NULL,
  feeling TINYINT NOT NULL,
  notes TEXT,
  next_time TEXT,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (workout_id) REFERENCES workouts(id) ON DELETE SET NULL,
  FOREIGN KEY (type_id) REFERENCES workout_types(id),
  CHECK (intensity BETWEEN 1 AND 5),
  CHECK (feeling BETWEEN 1 AND 5)
);

INSERT INTO workout_types (name) VALUES
  ('Strength'), ('Running'), ('Hyrox'), ('Swimming'),
  ('Cycling'), ('HIIT'), ('Yoga'), ('Other');

INSERT INTO workouts (title, description, type_id, duration_min, intensity) VALUES
  ('Heavy Lower Body', 'Squats, deadlifts, lunges', 1, 60, 5),
  ('Easy Treadmill Run', 'Steady pace, conversational effort', 2, 35, 2),
  ('Hyrox Simulation', 'Sled pull, wall balls, rowing and runs', 3, 75, 5),
  ('Endurance Swim', 'Continuous freestyle with short rests', 4, 45, 3),
  ('Mobility Flow', 'Gentle yoga and stretching', 7, 30, 1);
-- MoodMove: tables and workouts for the full demo (training screen, weights, history).
-- It is SAFE to run on your existing database: it keeps your users and logs.
-- You can run it more than once; it will not create duplicates.
--
--   /usr/local/mysql/bin/mysql -u root -p moodmove < sql/demo_update.sql

-- The exercises inside each workout (what you do in the training screen)
CREATE TABLE IF NOT EXISTS workout_exercises (
  id INT AUTO_INCREMENT PRIMARY KEY,
  workout_id INT NOT NULL,
  position TINYINT NOT NULL,
  name VARCHAR(100) NOT NULL,
  target VARCHAR(50),
  uses_weight TINYINT(1) NOT NULL DEFAULT 0,
  FOREIGN KEY (workout_id) REFERENCES workouts(id) ON DELETE CASCADE
);

-- What the user did in each exercise of a finished session (weight and note)
CREATE TABLE IF NOT EXISTS log_entries (
  id INT AUTO_INCREMENT PRIMARY KEY,
  log_id INT NOT NULL,
  position TINYINT NOT NULL,
  name VARCHAR(100) NOT NULL,
  target VARCHAR(50),
  weight DECIMAL(6,1) NULL,
  note VARCHAR(255),
  FOREIGN KEY (log_id) REFERENCES workout_logs(id) ON DELETE CASCADE
);

-- Distance in miles for running workouts (adds the column only if it is not there yet)
SET @has_distance = (SELECT COUNT(*) FROM information_schema.columns
  WHERE table_schema = DATABASE() AND table_name = 'workout_logs' AND column_name = 'distance_mi');
SET @add_distance = IF(@has_distance = 0,
  'ALTER TABLE workout_logs ADD COLUMN distance_mi DECIMAL(6,2) NULL AFTER duration_min',
  'DO 0');
PREPARE add_distance_stmt FROM @add_distance;
EXECUTE add_distance_stmt;
DEALLOCATE PREPARE add_distance_stmt;

-- What the user really did in each exercise, for example "3 x 6" when the target was "4 x 6"
SET @has_done = (SELECT COUNT(*) FROM information_schema.columns
  WHERE table_schema = DATABASE() AND table_name = 'log_entries' AND column_name = 'done');
SET @add_done = IF(@has_done = 0,
  'ALTER TABLE log_entries ADD COLUMN done VARCHAR(50) NULL AFTER target',
  'DO 0');
PREPARE add_done_stmt FROM @add_done;
EXECUTE add_done_stmt;
DEALLOCATE PREPARE add_done_stmt;

-- More official workouts to swipe through (only the ones that are not there yet)
INSERT INTO workouts (title, description, type_id, duration_min, intensity)
SELECT n.title, n.description, (SELECT id FROM workout_types WHERE name = n.type), n.duration_min, n.intensity
FROM (
  SELECT 'Upper Body Push' AS title, 'Chest, shoulders and triceps' AS description, 'Strength' AS type, 50 AS duration_min, 4 AS intensity
  UNION ALL SELECT 'Pull Day', 'Back and biceps', 'Strength', 50, 4
  UNION ALL SELECT 'Glutes and Hamstrings', 'Hip thrusts and single leg work', 'Strength', 55, 4
  UNION ALL SELECT 'Core and Abs', 'Short and focused core session', 'Strength', 25, 3
  UNION ALL SELECT 'HIIT Intervals', 'Hard intervals with short rests', 'HIIT', 30, 5
  UNION ALL SELECT 'Spin Class', 'Cycling intervals at your own resistance', 'Cycling', 45, 4
  UNION ALL SELECT 'Recovery Walk', 'Easy walk to loosen up the legs', 'Other', 30, 1
) AS n
WHERE n.title NOT IN (SELECT title FROM workouts);

-- Exercises for every official workout that does not have any yet
INSERT INTO workout_exercises (workout_id, position, name, target, uses_weight)
SELECT w.id, v.pos, v.name, v.target, v.uw
FROM workouts w
JOIN (
  SELECT 'Heavy Lower Body' AS title, 1 AS pos, 'Back squat' AS name, '4 x 6' AS target, 1 AS uw
  UNION ALL SELECT 'Heavy Lower Body', 2, 'Romanian deadlift', '3 x 8', 1
  UNION ALL SELECT 'Heavy Lower Body', 3, 'Walking lunges', '3 x 10 each leg', 1
  UNION ALL SELECT 'Heavy Lower Body', 4, 'Leg press', '3 x 12', 1
  UNION ALL SELECT 'Heavy Lower Body', 5, 'Calf raises', '3 x 15', 1

  UNION ALL SELECT 'Easy Treadmill Run', 1, 'Warm-up walk', '5 min', 0
  UNION ALL SELECT 'Easy Treadmill Run', 2, 'Steady run', '25 min', 0
  UNION ALL SELECT 'Easy Treadmill Run', 3, 'Cool-down walk', '5 min', 0

  UNION ALL SELECT 'Hyrox Simulation', 1, 'SkiErg', '1000 m', 0
  UNION ALL SELECT 'Hyrox Simulation', 2, 'Sled push', '4 x 12 m', 1
  UNION ALL SELECT 'Hyrox Simulation', 3, 'Sled pull', '4 x 12 m', 1
  UNION ALL SELECT 'Hyrox Simulation', 4, 'Burpee broad jumps', '80 m', 0
  UNION ALL SELECT 'Hyrox Simulation', 5, 'Rowing', '1000 m', 0
  UNION ALL SELECT 'Hyrox Simulation', 6, 'Farmers carry', '200 m', 1
  UNION ALL SELECT 'Hyrox Simulation', 7, 'Sandbag lunges', '100 m', 1
  UNION ALL SELECT 'Hyrox Simulation', 8, 'Wall balls', '100 reps', 1

  UNION ALL SELECT 'Endurance Swim', 1, 'Easy warm-up', '200 m', 0
  UNION ALL SELECT 'Endurance Swim', 2, 'Freestyle main set', '6 x 200 m', 0
  UNION ALL SELECT 'Endurance Swim', 3, 'Kick set', '4 x 50 m', 0
  UNION ALL SELECT 'Endurance Swim', 4, 'Cool-down', '100 m', 0

  UNION ALL SELECT 'Mobility Flow', 1, 'Cat-cow', '2 min', 0
  UNION ALL SELECT 'Mobility Flow', 2, 'Hip openers', '5 min', 0
  UNION ALL SELECT 'Mobility Flow', 3, 'Hamstring stretch', '3 min', 0
  UNION ALL SELECT 'Mobility Flow', 4, 'Spinal twist', '3 min', 0
  UNION ALL SELECT 'Mobility Flow', 5, 'Deep breathing', '5 min', 0

  UNION ALL SELECT 'Upper Body Push', 1, 'Bench press', '4 x 8', 1
  UNION ALL SELECT 'Upper Body Push', 2, 'Overhead press', '3 x 10', 1
  UNION ALL SELECT 'Upper Body Push', 3, 'Incline dumbbell press', '3 x 10', 1
  UNION ALL SELECT 'Upper Body Push', 4, 'Lateral raises', '3 x 15', 1
  UNION ALL SELECT 'Upper Body Push', 5, 'Triceps pushdown', '3 x 12', 1

  UNION ALL SELECT 'Pull Day', 1, 'Pull-ups', '4 x 6', 0
  UNION ALL SELECT 'Pull Day', 2, 'Barbell row', '4 x 8', 1
  UNION ALL SELECT 'Pull Day', 3, 'Lat pulldown', '3 x 10', 1
  UNION ALL SELECT 'Pull Day', 4, 'Face pulls', '3 x 15', 1
  UNION ALL SELECT 'Pull Day', 5, 'Biceps curls', '3 x 12', 1

  UNION ALL SELECT 'Glutes and Hamstrings', 1, 'Hip thrust', '4 x 10', 1
  UNION ALL SELECT 'Glutes and Hamstrings', 2, 'Sumo deadlift', '3 x 8', 1
  UNION ALL SELECT 'Glutes and Hamstrings', 3, 'Bulgarian split squat', '3 x 10 each leg', 1
  UNION ALL SELECT 'Glutes and Hamstrings', 4, 'Leg curl', '3 x 12', 1

  UNION ALL SELECT 'Core and Abs', 1, 'Plank', '3 x 45 sec', 0
  UNION ALL SELECT 'Core and Abs', 2, 'Dead bug', '3 x 12', 0
  UNION ALL SELECT 'Core and Abs', 3, 'Hanging knee raises', '3 x 10', 0
  UNION ALL SELECT 'Core and Abs', 4, 'Russian twists', '3 x 20', 1

  UNION ALL SELECT 'HIIT Intervals', 1, 'Assault bike sprints', '8 x 30 sec', 0
  UNION ALL SELECT 'HIIT Intervals', 2, 'Kettlebell swings', '4 x 15', 1
  UNION ALL SELECT 'HIIT Intervals', 3, 'Box jumps', '4 x 10', 0
  UNION ALL SELECT 'HIIT Intervals', 4, 'Battle ropes', '6 x 30 sec', 0

  UNION ALL SELECT 'Spin Class', 1, 'Warm-up ride', '10 min', 0
  UNION ALL SELECT 'Spin Class', 2, 'Hard intervals', '5 x 3 min', 0
  UNION ALL SELECT 'Spin Class', 3, 'Cool-down ride', '10 min', 0

  UNION ALL SELECT 'Recovery Walk', 1, 'Easy walk', '30 min', 0
) AS v ON v.title = w.title
WHERE w.created_by IS NULL
  AND NOT EXISTS (SELECT 1 FROM workout_exercises x WHERE x.workout_id = w.id);
