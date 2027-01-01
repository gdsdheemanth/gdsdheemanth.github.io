<!-- STYLE SAMPLE ONLY. This is a finished Core Java section, included to show the file format, depth, tone and block syntax. Write about your own section's subject, with your own examples; do not copy its content. -->

This is where Core Java starts, and it is written for someone who may be meeting Java for the first time. You know SQL and you have written some code before, so you already understand ideas such as values, conditions and loops. What is new is how Java does them: every variable has a declared type, every piece of code lives inside a class, and a program is compiled before it runs. By the end of this section you will have a working Java setup and you will understand the language basics and object-oriented programming (OOP) well enough to read real Spring Boot code and to answer the classic Core Java interview questions.

**What you will be able to do afterwards**

- Install JDK 21, compile and run Java from the terminal and from IntelliJ IDEA, and explain what the JDK, JRE and JVM each do.
- Use primitive types, wrapper classes, strings, arrays, loops and the modern `switch` correctly, and avoid the traps interviewers ask about (the `Integer` cache, `==` on strings, integer overflow).
- Design classes with constructors, encapsulation, inheritance, interfaces and polymorphism, and explain dynamic dispatch.
- Write correct `equals` and `hashCode` methods, build immutable classes, and choose between enums, records and sealed classes.

**The big picture.** Java is a **compiled, statically typed, object-oriented** language that runs on a virtual machine. You write `.java` files; the compiler (`javac`) checks every type and turns them into **bytecode** (`.class` files); the **Java Virtual Machine** (JVM) loads that bytecode and runs it, compiling the busy parts into fast machine code while the program runs. Inside your program, everything you build is either a **primitive value** (a plain number, character or boolean) or an **object** on the heap that you reach through a **reference**. Hold on to that last sentence: most Java surprises, from `==` on strings to "Java is pass-by-value", follow from it.

Each topic follows the usual order: plain words, explanation, Go deeper, Check yourself, and resources to learn more.

> **Tip:** Keep `jshell` (Java's interactive prompt, installed with the JDK) open while you read. Type `jshell` in a terminal, paste a line such as `Integer.valueOf(127) == Integer.valueOf(127)`, and see the answer. It is the quickest way to settle any doubt.

## Setup & language basics

Before writing classes you need a working toolchain and the small building blocks every program uses: types, operators, loops, arrays and strings. This group covers them in that order. If you come from SQL, the biggest change is that Java checks types **before** the program runs: a variable declared as `int` can never hold text, and the compiler refuses code that tries.

[[fig:corebasics_pipeline]]

### JDK vs JRE vs JVM; install JDK 21 (Eclipse Temurin), IntelliJ IDEA Community

::: plain
Think of a recipe written in English that must be cooked in kitchens all over the world. The **JDK** (Java Development Kit) is the full kit for the person writing recipes: it includes a translator (`javac`) that turns your recipe into a universal recipe card format called **bytecode**. The **JVM** (Java Virtual Machine) is the cook in each kitchen who can read those cards, on Windows, macOS or Linux alike. The **JRE** (Java Runtime Environment) is just the cook plus the pantry of standard ingredients (the core libraries), without the writing tools. As a developer you install the JDK, which contains everything.
:::

**The three pieces.**

| Piece | Contains | Who needs it |
|---|---|---|
| **JVM** | The engine that loads `.class` files, verifies them, interprets bytecode and compiles hot code to machine code, plus the garbage collector | Every machine that runs Java |
| **JRE** | A JVM plus the standard class library (`java.lang`, `java.util`...) | Machines that only run Java programs |
| **JDK** | A JRE plus development tools: `javac`, `jshell`, `javap`, `jar`, `jdeps`, `jlink`, a debugger | Developers (you) |

Since Java 11, Oracle and most vendors no longer ship a separate JRE download; you install a JDK, and for production you either use the JDK or build a trimmed runtime with `jlink`. You will still hear "JRE" in interviews, so know what it means.

**Installing JDK 21.** Java is open source (the OpenJDK project), and several vendors build and support it. **Eclipse Temurin** from the Adoptium project is free, well tested and the usual choice. Pick one way:

```bash
# macOS (Homebrew)
brew install --cask temurin@21

# Windows (winget)
winget install EclipseAdoptium.Temurin.21.JDK

# macOS or Linux, managing several versions with SDKMAN
sdk install java 21.0.9-tem       # the exact version string comes from: sdk list java
```

Then open a new terminal and check:

```bash
java -version      # should mention 21
javac -version     # the compiler; if this is missing you installed a JRE only
```

If `java -version` shows an older version, another Java is earlier on your `PATH` (the list of folders the shell searches for commands). Set `JAVA_HOME` to the JDK folder and put `$JAVA_HOME/bin` first on `PATH`.

**From source to running program.** Create `Hello.java`:

```java
public class Hello {
    public static void main(String[] args) {
        int total = 2 + 3;
        System.out.println("Hello, Java! total = " + total);
    }
}
// Output:
// Hello, Java! total = 5
```

Compile and run it in two steps:

```bash
javac Hello.java     # creates Hello.class (bytecode)
java Hello           # starts a JVM, loads class Hello, calls its main method
```

Note that `java` takes the **class name** (`Hello`), not the file name. Since Java 11 you can also run a single source file directly with `java Hello.java`: the launcher compiles it in memory and runs it. That is perfect for small experiments, and every complete example in this course runs this way.

**IntelliJ IDEA.** Most Java teams use IntelliJ IDEA. Download it from JetBrains (or use the JetBrains Toolbox app). The free edition is enough for this whole course, including Maven and Gradle projects; from version 2025.3 JetBrains ships a single IntelliJ IDEA download in which the former Community features stay free. Create a new project, choose "Java", select your Temurin 21 JDK as the project SDK (IntelliJ can also download one for you), and run `main` with the green arrow in the gutter. Learn three shortcuts early: run, debug, and "show intention actions" (Alt+Enter, or Option+Enter on macOS), which offers fixes for red underlines.

> **Pitfall:** "error: class Hello is public, should be declared in a file named Hello.java" means the file name and the public class name differ. A public top-level class must live in a file with exactly the same name, including capital letters.

> **Tip:** Use the debugger from week one. Click the gutter to set a breakpoint, run in debug mode, then step over (F8) and step into (F7) while watching the variables panel. It teaches you more than any `println`.

::: deeper
**What the bytecode looks like.** `javap -c Hello` disassembles the class file. The interesting part:

```text
public static void main(java.lang.String[]);
  Code:
     0: iconst_5
     1: istore_1
     2: getstatic     #7    // Field java/lang/System.out:Ljava/io/PrintStream;
     5: iload_1
     6: invokedynamic #13,  0   // InvokeDynamic #0:makeConcatWithConstants:(I)Ljava/lang/String;
    11: invokevirtual #17   // Method java/io/PrintStream.println:(Ljava/lang/String;)V
    14: return
```

Three things to notice. The compiler already computed `2 + 3` (constant folding), so the bytecode just pushes `5`. The bytecode is a **stack machine**: instructions push values onto an operand stack and pop them. And string `+` became an `invokedynamic` call (since Java 9, JEP 280), which lets the JVM choose the fastest concatenation strategy at run time. A class file starts with the magic bytes `CAFEBABE`, followed by its version: Java 21 writes major version 65, and an older JVM refuses newer class files with `UnsupportedClassVersionError`.

**What the JVM does when you run `java Hello`.**

1. **Class loading.** Three loaders cooperate: the bootstrap loader (core `java.*` classes), the platform loader, and the application loader (your classpath). Each asks its parent first (parent delegation), so nobody can replace `java.lang.String` with their own.
2. **Linking.** The **verifier** checks that the bytecode is type-safe and cannot corrupt memory; then static fields get default values and symbolic references are resolved.
3. **Initialization.** Static initializers run, once, the first time the class is actively used.
4. **Execution.** The interpreter runs bytecode immediately. Methods that run often become "hot" and the **JIT** (just-in-time) compilers turn them into native code: C1 compiles quickly with light optimization, C2 later recompiles the hottest code with aggressive optimization (inlining, escape analysis, loop unrolling). This is **tiered compilation**, and it is why Java programs get faster after a warm-up period.

> **Interview:** "Is Java compiled or interpreted?" Both. `javac` compiles source to platform-independent bytecode ahead of time. At run time the JVM interprets that bytecode and JIT-compiles hot methods to native machine code. That combination gives "write once, run anywhere" with near-native speed.

> **Interview:** "JDK vs JRE vs JVM?" The JVM runs bytecode. The JRE is the JVM plus the standard libraries, enough to run programs. The JDK is the JRE plus the developer tools (`javac`, `jshell`, `javap`, `jar`), needed to build programs.

**Version notes.** Java releases a new version every six months; every two years one becomes a long-term support (LTS) release: 8, 11, 17, 21 and 25 (September 2025). Java 22 added multi-file source launching (`java Main.java` can now use other source files in the same folder). Java 25 finalized compact source files (JEP 512): a file can contain just `void main() { IO.println("Hi"); }` with no class declaration, which makes first programs shorter. Code in this course targets 21, the version most companies run.
:::

::: check
?? What is the difference between the JDK and the JRE?
The JRE is the JVM plus the standard class library, enough to run Java programs. The JDK adds the development tools, above all the compiler `javac`, plus `jshell`, `javap`, `jar` and others.

?? What does `javac Hello.java` produce, and what does `java Hello` do with it?
It produces `Hello.class`, which holds bytecode. `java Hello` starts a JVM, loads and verifies that class, and calls its `public static void main(String[] args)` method; hot code is later JIT-compiled to native code.

?? Why can the same `.class` file run on Windows and Linux?
Bytecode targets the JVM, not a real processor. Each operating system has its own JVM that translates the same bytecode into its own machine code.
:::

::: resources
- Docs: [Getting started with Java](https://dev.java/learn/getting-started/) · the official first steps: install, compile, run
- Docs: [Eclipse Temurin downloads](https://adoptium.net/temurin/releases/) · installers for every platform and version
- Docs: [The java launcher](https://docs.oracle.com/en/java/javase/21/docs/specs/man/java.html) · every option, including source-file mode
- Article: [JVM architecture explained](https://www.baeldung.com/jvm-vs-jre-vs-jdk) · Baeldung on JDK vs JRE vs JVM
- Spec: [JEP 512: Compact source files and instance main methods](https://openjdk.org/jeps/512) · the Java 25 simplification for first programs
- Docs: [IntelliJ IDEA: create your first Java application](https://www.jetbrains.com/help/idea/creating-and-running-your-first-java-application.html) · project setup, run and debug
:::


[... the remaining topics of the section are omitted from this sample ...]

## Wrap-up

### Cheat sheet

| Task | Code |
|---|---|
| Compile and run | `javac Hello.java` then `java Hello`, or just `java Hello.java` |
| Compare wrapper values | `a.equals(b)`, never `a == b` (cache only covers -128 to 127) |
| Avoid silent overflow | `Math.addExact(a, b)`, or use `long` / `BigDecimal` for money |
| Print an array | `Arrays.toString(a)`, `Arrays.deepToString(grid)` |
| Compare strings | `"PAID".equals(status)` (null-safe), never `==` |
| Build text in a loop | `StringBuilder sb = new StringBuilder(); sb.append(x);` |
| Multi-line SQL or JSON | text block: `"""` on its own line, then the text |
| Switch that returns a value | `var x = switch (s) { case A, B -> 1; default -> 0; };` |
| Type test and cast in one step | `if (o instanceof String s && !s.isBlank())` |
| Call another constructor | `this(...)` or `super(...)` as the first statement |
| Interface helper with a body | `default`, `static` or `private` method in the interface |
| Constant | `static final int MAX_RETRIES = 3;` |
| Lazy thread-safe singleton | holder class idiom, or `enum Singleton { INSTANCE; }` |
| Value class equality | override `equals` and `hashCode` together with the same fields (`Objects.hash`) |
| Copy an object | copy constructor `new Basket(other)` rather than `clone()` |
| Immutable class | `final` class, `private final` fields, no setters, `List.copyOf` for inputs |
| Data carrier | `record Money(long paise, String currency) { Money { /* validate */ } }` |
| Closed set of types | `sealed interface R permits A, B {}` plus an exhaustive `switch` |

### Practice

::: try
**1. Predict the output.** Work it out on paper first, then run it.

```java
public class Predict {
    static void change(StringBuilder sb, String s, int n) {
        sb.append("!");
        s = s + "!";
        n = n + 1;
    }

    public static void main(String[] args) {
        Integer a = 100, b = 100, c = 1000, d = 1000;
        System.out.println((a == b) + " " + (c == d) + " " + c.equals(d));
        String s1 = "hi", s2 = "h" + "i", s3 = new String("hi");
        System.out.println((s1 == s2) + " " + (s1 == s3) + " " + s1.equals(s3));
        StringBuilder sb = new StringBuilder("wow");
        String s = "wow";
        int n = 1;
        change(sb, s, n);
        System.out.println(sb + " " + s + " " + n);
    }
}
```
:::

?? Answer to 1
`true false true`, then `true false true`, then `wow! wow 1`. The `Integer` cache covers 100 but not 1000; `"h" + "i"` is a compile-time constant so it is pooled, while `new String` is a separate object; and Java passes copies of values: the method mutated the shared `StringBuilder`, but reassigning `s` and `n` only changed its local copies.

::: try
**2. Palindrome check (live-coding classic).** Write `static boolean isPalindrome(String text)` that ignores case and every character that is not a letter or digit, so `"A man, a plan, a canal: Panama"` is a palindrome. Do it in O(n) time without building a reversed copy. Print the results for that sentence, `"race a car"` and `""`.
:::

?? A solution to 2

```java
public class Palindrome {
    static boolean isPalindrome(String text) {
        int left = 0, right = text.length() - 1;
        while (left < right) {
            char l = text.charAt(left), r = text.charAt(right);
            if (!Character.isLetterOrDigit(l)) { left++; continue; }
            if (!Character.isLetterOrDigit(r)) { right--; continue; }
            if (Character.toLowerCase(l) != Character.toLowerCase(r)) return false;
            left++;
            right--;
        }
        return true;
    }

    public static void main(String[] args) {
        System.out.println(isPalindrome("A man, a plan, a canal: Panama"));
        System.out.println(isPalindrome("race a car"));
        System.out.println(isPalindrome(""));
    }
}
// Output:
// true
// false
// true
```

Two pointers walk inwards, skipping punctuation, so the check uses O(1) extra memory. In an interview, mention the edge cases (empty string, only punctuation, mixed case) before you start coding.

::: try
**3. Deduplicate employees.** An HR import produces `Employee` objects with `id`, `email` and `name`. Two rows describe the same person when the `id` matches and the email matches ignoring case. Write the class so that a `HashSet<Employee>` removes duplicates, and show that adding `(7, "asha@corp.com", "Asha")` and `(7, "ASHA@corp.com", "Asha R")` leaves one element.
:::

?? A solution to 3

```java
import java.util.HashSet;
import java.util.Locale;
import java.util.Objects;
import java.util.Set;

public class Dedup {
    public static void main(String[] args) {
        Set<Employee> people = new HashSet<>();
        people.add(new Employee(7, "asha@corp.com", "Asha"));
        people.add(new Employee(7, "ASHA@corp.com", "Asha R"));
        people.add(new Employee(8, "ben@corp.com", "Ben"));
        System.out.println(people.size());
    }
}

final class Employee {
    private final int id;
    private final String email;
    private final String name;

    Employee(int id, String email, String name) {
        this.id = id;
        this.email = email.toLowerCase(Locale.ROOT);   // normalize once, so equals and hashCode agree
        this.name = name;
    }

    @Override public boolean equals(Object o) {
        if (this == o) return true;
        if (!(o instanceof Employee e)) return false;
        return id == e.id && email.equals(e.email);
    }

    @Override public int hashCode() { return Objects.hash(id, email); }

    @Override public String toString() { return "Employee[" + id + ", " + email + ", " + name + "]"; }
}
// Output:
// 2
```

Normalizing the email in the constructor is the key step. If `equals` used `equalsIgnoreCase` while `hashCode` hashed the raw email, equal objects could get different hash codes and the contract would break. `name` is deliberately left out of both methods, because it is not part of the identity.

::: try
**4. Model notifications with sealed types.** ShopSphere sends `Email(to, subject)`, `Sms(phone, text)` and `Push(deviceId, title, silent)` notifications. Model them as records under a sealed interface, and write a `describe` method with an exhaustive `switch` (no `default`) that prints `email to ...`, `sms to ...`, and for push either `silent push to ...` or `push to ...: title`. Then add a fourth type in your head: what does the compiler do?
:::

?? A solution to 4

```java
import java.util.List;

public class Notifications {
    sealed interface Notification permits Email, Sms, Push {}
    record Email(String to, String subject) implements Notification {}
    record Sms(String phone, String text) implements Notification {}
    record Push(String deviceId, String title, boolean silent) implements Notification {}

    static String describe(Notification n) {
        return switch (n) {
            case Email e -> "email to " + e.to() + ": " + e.subject();
            case Sms s -> "sms to " + s.phone();
            case Push p when p.silent() -> "silent push to " + p.deviceId();
            case Push p -> "push to " + p.deviceId() + ": " + p.title();
        };
    }

    public static void main(String[] args) {
        List<Notification> all = List.of(
            new Email("asha@mail.com", "Order shipped"),
            new Sms("+91-9000000000", "OTP 1234"),
            new Push("dev-1", "Sale!", false),
            new Push("dev-2", "sync", true));
        all.forEach(n -> System.out.println(describe(n)));
    }
}
// Output:
// email to asha@mail.com: Order shipped
// sms to +91-9000000000
// push to dev-1: Sale!
// silent push to dev-2
```

If you add `record WhatsApp(...)` to the `permits` list, `describe` stops compiling with "the switch expression does not cover all possible input values", pointing you to exactly the code that must handle the new type.

### What comes next

You can now write and run Java programs, use its types, strings and arrays correctly, and design classes with the four pillars, interfaces, a correct `equals` and `hashCode`, immutability, enums, records and sealed types. The next section, **Core Java 2: exceptions, generics and collections**, builds directly on this: exceptions use the class hierarchy you just learned, generics make your classes type-safe for any element type, and the collections framework (`ArrayList`, `HashMap`, `TreeSet` and friends) is where `equals`, `hashCode` and `compareTo` do their real work, including how `HashMap` buckets function inside.
