// Makes the menu of the plain HTML pages (Home, About) match who is logged in.
// Visitors see Log in / Register. Logged in users see Dashboard, History and Log out.
// Nobody is logged out by visiting these pages: only the Log out link does that.

fetch("/api/me")
  .then(function(response) { return response.json(); })
  .then(function(data)
  {
    if(!data.loggedIn)
      return;

    // The main menu at the top of the page
    const menu = document.querySelector("p.menu");
    if(menu)
      menu.innerHTML =
        "<a href='/index.html'>Home</a> | " +
        "<a href='/dashboard'>Dashboard</a> | " +
        "<a href='/swipe.html'>Swipe</a> | " +
        "<a href='/history'>History</a> | " +
        "<a href='/about.html'>About</a> | " +
        "<a href='/logout'>Log out</a>";

    // The "Create an account | Log in" line on the home page
    document.querySelectorAll("p.menu").forEach(function(p)
    {
      if(p !== menu && p.querySelector("a[href='register.html']"))
        p.innerHTML = "<a href='/dashboard'>Go to your dashboard</a>";
    });
  })
  .catch(function() {});
