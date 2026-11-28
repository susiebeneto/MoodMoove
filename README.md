# MoodMove

A workout website: create an account, get a suggested workout, swipe to find one that
matches your mood, log your weights and notes, and look back at every session on a calendar.

## Run it on your computer
1. Install the packages: `npm install`
2. Create the tables and workouts (safe to run more than once):
   `mysql -u root -p moodmove < sql/demo_update.sql`
3. Check that `db-config.js` has your MySQL password (this file is not uploaded to GitHub).
4. Start the server: `node server.js`
5. Open http://localhost:3000

## Pages
- `/index.html`: home
- `/register.html` and `/login.html`: accounts
- `/dashboard`: suggested workout, stats, today's matches, recent sessions
- `/swipe.html`: swipe through workouts (Like adds a match with a Start link)
- `/workout/:id`: training screen (weights, notes, intensity, how you felt)
- `/workout/new`: log your own workout
- `/history`: calendar and past sessions

## Files
- `server.js`: Express server and all the routes
- `views/`: Pug templates for the pages that show database data
- `public/`: HTML, CSS, JavaScript and images
- `sql/`: database scripts
- `db-config.js`: MySQL password (not uploaded to GitHub)
