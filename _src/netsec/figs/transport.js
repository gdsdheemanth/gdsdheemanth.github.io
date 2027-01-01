Object.assign(FIGS, {
transport_handshake:{ t:"A TCP connection from open to close", cap:"Three segments open a connection (one round trip before the client can send data). Closing takes a FIN and an ACK in each direction, and the side that closes first waits in TIME_WAIT.",
  svg:S("transport1", 440, "Client and server lifelines with SYN, SYN-ACK and ACK arrows, then FIN and ACK arrows in both directions, with the TCP state at each end",
    B(40, 8, 160, 34, "sp", ["Client"]) + B(560, 8, 160, 34, "st", ["Server"]) +
    '<path class="dash" d="M120 42 L120 430"/><path class="dash" d="M640 42 L640 430"/>' +
    A("transport1", "M120 66 L636 92") + T(380, 72, "SYN  (seq = x, options)", "mono", "middle") +
    A("transport1", "M640 112 L124 138") + T(380, 118, "SYN+ACK  (seq = y, ack = x+1)", "mono", "middle") +
    A("transport1", "M120 158 L636 184") + T(380, 164, "ACK  (ack = y+1)", "mono", "middle") +
    T(380, 208, "data flows in both directions", "sm", "middle") +
    A("transport1", "M120 232 L636 258") + T(380, 238, "FIN  (I have no more to send)", "mono", "middle") +
    A("transport1", "M640 276 L124 302") + T(380, 282, "ACK", "mono", "middle") +
    A("transport1", "M640 322 L124 348") + T(380, 328, "FIN", "mono", "middle") +
    A("transport1", "M120 368 L636 394") + T(380, 374, "ACK", "mono", "middle") +
    T(108, 70, "SYN_SENT", "sm", "end") + T(108, 162, "ESTABLISHED", "sm", "end") + T(108, 236, "FIN_WAIT_1", "sm", "end") + T(108, 306, "FIN_WAIT_2", "sm", "end") + T(108, 396, "TIME_WAIT", "sm", "end") +
    T(652, 96, "SYN_RCVD", "sm", "start") + T(652, 188, "ESTABLISHED", "sm", "start") + T(652, 262, "CLOSE_WAIT", "sm", "start") + T(652, 352, "LAST_ACK", "sm", "start") + T(652, 414, "CLOSED", "sm", "start")) },

transport_window:{ t:"The sliding window over the byte stream", cap:"Bytes to the left of the window are acknowledged. The sender may have at most one window of unacknowledged bytes in flight. Each new ACK slides the window to the right.",
  svg:S("transport2", 230, "A row of four regions: acknowledged bytes, bytes in flight, bytes that may be sent now, and bytes outside the window, with a bracket over the window",
    T(210, 50, "last ACK received", "sm", "middle") + T(380, 50, "next byte to send", "sm", "middle") + T(550, 50, "right edge of window", "sm", "middle") +
    B(40, 60, 170, 56, "fill", ["Sent and ACKed", "can be forgotten"]) + B(210, 60, 170, 56, "st", ["Sent, not ACKed", "in flight"]) +
    B(380, 60, 170, 56, "okf", ["Can send now", "window not yet full"]) + B(550, 60, 170, 56, "box", ["Not allowed yet", "outside the window"]) +
    '<path class="ln" d="M210 128 L210 136 L550 136 L550 128"/>' +
    T(380, 158, "window = min(receive window, congestion window)", "sm", "middle") +
    A("transport2", "M250 190 L520 190") + T(385, 214, "every new ACK slides the window to the right", "sm", "middle")) },

transport_sawtooth:{ t:"Congestion window over time: slow start, then the sawtooth", cap:"The window doubles each round trip until the first loss, then grows by about one segment per round trip and is cut back (halved for classic Reno, multiplied by 0.7 for CUBIC) whenever a loss is detected.",
  svg:S("transport3", 300, "A graph of congestion window against time: an exponential rise, then repeating linear growth and sudden drops after each loss",
    '<path class="ln" d="M60 250 L60 30"/><path class="ln" d="M60 250 L720 250"/>' +
    T(60, 22, "cwnd", "sm", "middle") + T(700, 270, "time (round trips)", "sm", "end") +
    '<path class="acc" d="M60 240 C100 238 130 205 165 150 L300 88 L300 169 L430 88 L430 169 L560 88 L560 169 L690 88"/>' +
    T(112, 268, "slow start", "sm", "middle") + T(200, 200, "+1 segment per round trip", "sm", "start") +
    T(300, 74, "loss detected", "sm", "middle") + T(312, 188, "window cut on loss", "sm", "start")) },

transport_hol:{ t:"Head-of-line blocking: TCP versus QUIC", cap:"One lost packet stalls everything behind it on a single TCP connection, even data from unrelated requests. QUIC tracks loss per stream, so only the stream that lost data waits.",
  svg:S("transport4", 290, "Top: one TCP byte stream where a lost packet blocks later packets. Bottom: two QUIC streams where only the stream with the lost packet waits",
    T(30, 34, "TCP: one ordered byte stream", "b", "start") +
    B(40, 46, 100, 40, "fill", ["A1"]) + B(160, 46, 100, 40, "fill", ["B1"]) + B(280, 46, 100, 40, "pr", ["A2 lost"]) + B(400, 46, 100, 40, "ka", ["B2 waits"]) + B(520, 46, 100, 40, "ka", ["A3 waits"]) +
    T(40, 108, "B2 and A3 have arrived, but TCP cannot hand them to the application until A2 is retransmitted.", "sm", "start") +
    T(30, 152, "QUIC: independent streams", "b", "start") +
    T(40, 178, "stream A", "sm", "start") + B(110, 164, 100, 36, "fill", ["A1"]) + B(230, 164, 100, 36, "pr", ["A2 lost"]) + B(350, 164, 100, 36, "ka", ["A3 waits"]) +
    T(40, 226, "stream B", "sm", "start") + B(110, 210, 100, 36, "fill", ["B1"]) + B(230, 210, 100, 36, "okf", ["B2"]) +
    T(480, 232, "B2 is delivered at once", "sm", "start") + T(40, 276, "Only stream A waits for its retransmission.", "sm", "start")) },
});
