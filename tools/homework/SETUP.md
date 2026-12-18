# Setting up homework (once)

Homework is done while your teacher page is closed, so it waits online in a free Firebase project: Google's
database, in your own Google account. Your folder still keeps a copy of each classroom's homework
(`classrooms/<CODE>/homework/`).

The free plan (Spark) needs no card. It allows 1 GB stored and 50,000 reads and 20,000 writes a day, far more
than one tutor uses.

## 1. Make the project
1. Go to <https://console.firebase.google.com> and sign in with the Google account you'll grade with.
2. **Create a project**. Any name works, like `rtn-homework`. You can turn Google Analytics off.

## 2. The database
1. In the left menu: **Build › Firestore Database › Create database**.
2. Pick a location near you (for example `nam5 (United States)`), then **Start in production mode**.
3. Open the **Rules** tab. Replace everything with the contents of `tools/homework/firestore.rules`.
4. Change `YOUR_EMAIL_HERE` to your Google email (keep the quotes), then **Publish**.

## 3. Signing in with Google
1. **Build › Authentication › Get started**.
2. **Sign-in method › Google › Enable**, pick your support email, **Save**.
3. **Settings › Authorized domains**: add `roamingthenumerals.com`. (`localhost` is there already.)

## 4. Connect the website
1. Click the gear beside **Project Overview**, then **Project settings**.
2. Under **Your apps**, click the web button (`</>`). Give it a nickname, leave Hosting off, **Register app**.
3. Copy the values out of `firebaseConfig` (`apiKey`, `authDomain`, `projectId`, `appId`) into `js/homework/config.js`,
   in the shape shown there. They're meant to be public: the rules decide who can do what.
4. Publish the website. (Or send the values to Claude, and it'll paste them in.)

## 5. Use it
1. On your teacher page, open a classroom, then **Homework**, then **Sign in with Google**.
2. Press **Turn on homework**, and send your student the homework link.
3. Press **+ New assignment**, pick questions from your question bank, set a due date, and press **Assign**.

What your student does shows up when you open the classroom's Homework page. Questions they ask show on Home
until you answer them.

## Good to know
- The homework link is the key to that classroom's homework. Anyone with the link can see it and hand in work, the
  same way anyone with the classroom link can ask to join. **Turn off the link** on the Homework page stops it.
- Answers are checked in the student's browser, so a student who digs through the page's code could find a set
  answer.
- Taking back an assignment deletes it and the tries at it from Firebase. Deleting a classroom on the teacher page
  leaves its homework in Firebase. Turn off its link first, or delete it in the Firebase console
  (Firestore Database › Data › `hw`).
