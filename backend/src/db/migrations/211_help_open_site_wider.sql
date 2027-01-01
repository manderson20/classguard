-- Approving an unblock request can now open the site for policies or the whole
-- district. Only updates the article while it still has the shipped text.

UPDATE kb_articles SET content_version = '0.56.3', updated_at = NOW(), content = replace(replace(replace(content,
  $kb$Choose who can open the site (the student, their whole class, or another class, group or student) and for how long, from 1 hour to until someone closes it. It opens within about a minute.$kb$,
  $kb$Choose who can open the site and for how long, from 1 hour to until someone closes it. That can be the student, their whole class, another class, group or student, everyone on one or more policies, or the whole district. The policies of whoever asked come first. You see how many students your choice reaches before you approve it. It opens within a few minutes.$kb$),
  $kb$- **Open it for everyone on a policy:** add the site to the **Allow / Block** tab of that policy.$kb$,
  $kb$- **Policies and the whole district:** you also need the "Policies" permission (Edit), and you have to say why. To change what a policy allows for good, you can also add the site to its **Allow / Block** tab.$kb$),
  $kb$On the school network, a site opens on devices where the person is signed in to Chrome with the ClassGuard extension.$kb$,
  $kb$The answer, who gave it and why stay with the request, under **Approved**.

On the school network, a site opens on devices where the person is signed in to Chrome with the ClassGuard extension. A site opened for the whole district also opens on every other device that uses ClassGuard for DNS, which looks up website addresses. The same goes for a policy chosen as the DNS Network Policy.$kb$)
WHERE slug = 'unblock-requests' AND md5(content) = '7dcd8a532146d907c5fa53f95d36e4db';
