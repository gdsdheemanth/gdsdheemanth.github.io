Object.assign(FIGS, {
linuxcli_expansion:{ t:"What the shell does to a command line", cap:"The shell rewrites your line in a fixed order before it starts any program. The program only ever sees the result: a list of plain words.", svg:S("linuxcli1", 250, "Stages of shell expansion from tokenising to exec",
  B(20, 30, 150, 54, "sp", ["1. Tokenise", "split on spaces,", "respect quotes"]) +
  B(210, 30, 150, 54, "sp", ["2. Braces", "{a,b} and {1..3}"]) +
  B(400, 30, 150, 54, "sp", ["3. Tilde, $var,", "$(cmd), $((n))"]) +
  B(590, 30, 150, 54, "sp", ["4. Word splitting", "on unquoted results"]) +
  A("linuxcli1", "M170 57 L208 57") + A("linuxcli1", "M360 57 L398 57") + A("linuxcli1", "M550 57 L588 57") +
  A("linuxcli1", "M665 86 L665 112 L95 112 L95 138") +
  B(20, 140, 150, 54, "st", ["5. Globbing", "*.txt becomes names"]) +
  B(210, 140, 150, 54, "st", ["6. Quote removal", "the quotes vanish"]) +
  B(400, 140, 150, 54, "st", ["7. Redirections", "&gt; &lt; 2&gt;&amp;1 set up"]) +
  B(590, 140, 150, 54, "ka", ["8. fork + exec", "program gets argv"]) +
  A("linuxcli1", "M170 167 L208 167") + A("linuxcli1", "M360 167 L398 167") + A("linuxcli1", "M550 167 L588 167") +
  T(380, 228, "Tip: put set -x in front of a script to watch the result of every step.", "sm", "middle")) },

linuxcli_inode:{ t:"Names, inodes and data", cap:"A file name is just an entry in a directory that points to an inode. A hard link is a second entry for the same inode; a symbolic link is a tiny file of its own that stores a path.", svg:S("linuxcli2", 270, "Directory entries pointing to inodes and data blocks",
  B(20, 20, 220, 200, "box", []) + T(34, 40, "Directory /tmp/w", "b") +
  B(34, 54, 192, 34, "fill", ["a.txt  : 825198"], false) +
  B(34, 98, 192, 34, "fill", ["hard.txt  : 825198"], false) +
  B(34, 142, 192, 34, "fill", ["soft.txt  : 825199"], false) +
  B(320, 40, 200, 80, "sp", ["inode 825198", "links = 2, mode, owner", "size 11, block pointers"]) +
  B(600, 50, 140, 60, "st", ["data blocks", "hello, more"]) +
  B(320, 150, 200, 60, "sp", ["inode 825199", "type: symbolic link"]) +
  A("linuxcli2", "M226 71 L318 71") +
  A("linuxcli2", "M226 115 L270 115 L270 95 L318 95") +
  A("linuxcli2", "M226 159 L318 175") +
  A("linuxcli2", "M520 80 L598 80") +
  T(540, 172, "its data is the text", "sm") + T(540, 190, "\"a.txt\", looked up by name", "sm") + T(540, 208, "every time it is opened", "sm")) },

linuxcli_perm:{ t:"Reading a mode string", cap:"Ten characters: a type, then three rwx triplets for owner, group and everyone else. Each triplet is a number from 0 to 7: read is 4, write is 2, execute is 1.", svg:S("linuxcli3", 250, "Breakdown of -rwxr-xr-- into type and three permission triplets with octal values",
  T(380, 24, "-rwxr-xr--   =   754", "b", "middle") +
  B(40, 44, 90, 48, "fill", ["-", "type"]) +
  B(170, 44, 160, 48, "sp", ["rwx", "owner (user)"]) +
  B(370, 44, 160, 48, "st", ["r-x", "group"]) +
  B(570, 44, 160, 48, "ka", ["r--", "others"]) +
  T(250, 122, "4 + 2 + 1 = 7", "mono", "middle") + T(450, 122, "4 + 0 + 1 = 5", "mono", "middle") + T(650, 122, "4 + 0 + 0 = 4", "mono", "middle") +
  T(85, 122, "- file, d dir,", "sm", "middle") + T(85, 140, "l symlink", "sm", "middle") +
  B(40, 160, 690, 70, "box", []) +
  T(56, 184, "A fourth, leading digit holds the special bits: 4 = setuid, 2 = setgid, 1 = sticky.", "sm") +
  T(56, 204, "They show up as s or t in place of x:  4755 = -rwsr-xr-x,  1777 = drwxrwxrwt", "sm") +
  T(56, 222, "(a capital S or T means the special bit is set but the x bit is not)", "sm")) },

linuxcli_streams:{ t:"Three streams and a pipe", cap:"Every process starts with file descriptors 0 (stdin), 1 (stdout) and 2 (stderr). Redirections and pipes only rewire where those descriptors point; the programs do not know.", svg:S("linuxcli4", 280, "A pipeline with stdin from a file, a pipe between two commands, stdout to a file and stderr to the terminal",
  B(20, 50, 100, 60, "fill", ["in.log"]) +
  B(190, 40, 150, 80, "sp", ["grep ERROR", "0 in, 1 out, 2 err"]) +
  B(420, 40, 140, 80, "sp", ["sort -u", "0 in, 1 out, 2 err"]) +
  B(630, 50, 110, 60, "fill", ["out.txt"]) +
  A("linuxcli4", "M120 80 L188 80") + T(154, 70, "&lt;", "mono", "middle") +
  A("linuxcli4", "M340 80 L418 80") + T(379, 70, "|", "mono", "middle") +
  A("linuxcli4", "M560 80 L628 80") + T(594, 70, "&gt;", "mono", "middle") +
  A("linuxcli4", "M265 122 L265 190", "acc") + A("linuxcli4", "M490 122 L490 190", "acc") +
  T(278, 160, "2 (stderr)", "sm") + T(503, 160, "2 (stderr)", "sm") +
  B(190, 192, 370, 44, "ka", ["Terminal (the screen)", "unless you add 2&gt; file"]) +
  T(380, 262, "grep ERROR &lt; in.log | sort -u &gt; out.txt", "mono", "middle")) },

linuxcli_sshtunnel:{ t:"A local port forward through a bastion", cap:"With ssh -L, the laptop listens on a local port. Anything sent there travels inside the encrypted SSH connection to the bastion, which then opens an ordinary TCP connection to the database.", svg:S("linuxcli5", 250, "Laptop, bastion and database with a tunnel from local port 5433 to db port 5432",
  B(20, 50, 190, 90, "sp", ["Your laptop", "psql -p 5433 localhost", "ssh listens on 5433"]) +
  B(300, 50, 170, 90, "st", ["Bastion", "sshd, public address"]) +
  B(560, 50, 180, 90, "ka", ["db.internal", "Postgres on 5432", "private network only"]) +
  A("linuxcli5", "M210 95 L298 95", "acc") + A("linuxcli5", "M470 95 L558 95") +
  T(254, 84, "SSH", "sm", "middle") + T(514, 84, "plain TCP", "sm", "middle") +
  T(254, 166, "encrypted, port 22", "sm", "middle") + T(514, 166, "inside the private network", "sm", "middle") +
  T(380, 210, "ssh -N -L 5433:db.internal:5432 ops@bastion.example.com", "mono", "middle") +
  T(380, 232, "-N: run no remote command, only forward", "sm", "middle")) },
});
