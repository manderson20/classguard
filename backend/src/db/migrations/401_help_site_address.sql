-- Help for changing the address (0.94.0).
INSERT INTO kb_articles (slug, title, category, content, page_paths, content_version) VALUES (
  'site-address', 'Change the Site Address', 'System',
  $kb$Moves your ClassHawk to another name, such as from `filter.example.org` to `classhawk.example.org`. Both names work at the same time, so nobody is cut off, and you can go back until you remove the old one.

Open **High Availability > Site Address**. With more than one server, every server follows by itself.

**Before the switch**
1. Click **Change Address**, type the new name and click **Start**. Nothing changes for anyone yet.
2. **DNS Record:** make a record for the new name that leads to the same place as the current one. If a name has one record for inside your school and one for the internet, do both. If ClassHawk's own DNS has the current name, **Add It to ClassHawk's DNS** does it for you there.
3. **Certificate for Both Addresses:** click **Get Certificate**. ClassHawk asks for it in the same way as your current certificate. If you add DNS records by hand, it shows one TXT record for each name: add them to your public DNS, wait a few minutes, and click **I Added Them**.
4. **Google Sign-In:** in Google Cloud, open **APIs & Services > Credentials**, then the web client ID that ClassHawk uses. Add the address shown under **Authorized redirect URIs** and keep the old one. Then sign in with Google at the new address. The step is done by itself.

**The switch**
5. Click **Switch**. ClassHawk first checks that it can reach itself at the new address. Links, emails and installers then use it, and Chrome moves over by itself within a minute. Staff who still open the old address see a bar with the new one. They sign in once at the new address.

**After the switch**
6. **Places Outside ClassHawk** lists what you change by hand, with the text to copy. It only shows what your school uses:
   - **Google Admin:** the installation URL and the policy of the Chrome extension.
   - **Macs:** the new profile for your MDM.
   - **Windows and Linux:** run the new installer over the app that is there.
   - **Wi-Fi and VPN:** the new profile, or the new name where someone typed a **Domain** in Google Admin, your MDM or on a device.
   - **Printed student cards:** they keep working on the My Lesson page. Only iPads that open a card with the Camera app need the old address.
7. **Devices and People** counts who uses which address. **Show What Is Left** has the names. **Not Seen Yet** means that a device was in use in the month before the change, but not since then, such as a Chromebook in a drawer.
8. **Remove the Old Address** when nothing uses it any more. It lists DHCP options and DNS records in which someone typed the old name: change those first. This can't be undone. Then you can delete its DNS record.

**Going back:** **Go Back to the Old Address** undoes the switch at any time before you remove the old address. Before the switch, **Cancel Change** ends it.

**Network Access (RADIUS), DHCP and DNS**
- NAS clients, their secrets and the UniFi profile stay the same. They use IP addresses.
- Your Wi-Fi certificate authority and the certificates of your devices stay the same.
- The Wi-Fi sign-in uses the same certificate as the website. iPhones that joined by hand may ask once to trust the new one, as they do after a renewal.
- DHCP gives out IP addresses, so devices keep the same DNS servers.

**Good to know**
- Screens, bookmarks and other programs that someone set up with the old address have to be changed by hand. Zabbix usually connects to the server's IP address, which stays the same.
- If a Chromebook can't reach the new address, it stays on the old one, and tries again by itself.
- The new address needs to open everywhere your devices are, also at home.
- The permission **Site Address** decides who can see this page and who can change the address.
$kb$, ARRAY['/admin/ha/site-address'], '0.94.0'
) ON CONFLICT (slug) DO NOTHING;
