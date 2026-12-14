"use client";

import { useEffect, useState, useCallback } from "react";
import { useParams, useRouter } from "next/navigation";
import { QRCodeSVG } from "qrcode.react";
import { supabase } from "@/lib/supabase";
import {
  AttendanceRow,
  SessionInfo,
  StudentRow,
  downloadAttendanceExcel,
  formatDateWithDay,
  getDeviceOwnersMap,
} from "@/lib/exportAttendance";

function generateToken(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export default function LiveSessionPage() {
  const params = useParams();
  const router = useRouter();
  const sessionId = Number(params?.id);

  const [session, setSession] = useState<SessionInfo | null>(null);
  const [sectionName, setSectionName] = useState<string>("");
  const [instructorId, setInstructorId] = useState<string | null>(null);
  const [students, setStudents] = useState<StudentRow[]>([]);
  const [attendance, setAttendance] = useState<AttendanceRow[]>([]);
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [qrToken, setQrToken] = useState<string>("");
  const [secondsLeft, setSecondsLeft] = useState<number>(30);
  const [loading, setLoading] = useState<boolean>(true);
  const [updatingId, setUpdatingId] = useState<string | null>(null);
  const [closing, setClosing] = useState<boolean>(false);

  const rotateToken = useCallback(async () => {
    if (!sessionId || session?.status !== "ACTIVE") return;
    const newToken = generateToken();
    setQrToken(newToken);
    setSecondsLeft(30);
    await supabase
      .from("sessions")
      .update({ qr_token: newToken })
      .eq("id", sessionId);
  }, [sessionId, session?.status]);

  const loadSessionData = useCallback(async () => {
    if (!sessionId) return;

    const { data: userData } = await supabase.auth.getUser();
    if (!userData.user) {
      router.replace("/login");
      return;
    }
    setInstructorId(userData.user.id);

    const { data: sessionData } = await supabase
      .from("sessions")
      .select("*")
      .eq("id", sessionId)
      .single();

    if (sessionData) {
      const sInfo = sessionData as SessionInfo;
      setSession(sInfo);
      setQrToken((prev) => prev || sInfo.qr_token);

      const { data: secData } = await supabase
        .from("sections")
        .select("name")
        .eq("id", sInfo.section_id)
        .single();
      if (secData) setSectionName(secData.name);

      const { data: enrollData } = await supabase
        .from("enrollments")
        .select("university_id")
        .eq("section_id", sInfo.section_id);

      const ids = (enrollData || []).map((e) => e.university_id as string);
      if (ids.length > 0) {
        const { data: studentData } = await supabase
          .from("students")
          .select("university_id, name")
          .in("university_id", ids)
          .order("name", { ascending: true });
        if (studentData) setStudents(studentData as StudentRow[]);
      }
    }

    const { data: attData } = await supabase
      .from("attendance")
      .select("*")
      .eq("session_id", sessionId);

    if (attData) setAttendance(attData as AttendanceRow[]);
    setLoading(false);
  }, [sessionId, router]);

  useEffect(() => {
    loadSessionData();
  }, [loadSessionData]);

  useEffect(() => {
    if (session?.status !== "ACTIVE") return;
    const timer = setInterval(() => {
      setSecondsLeft((prev) => {
        if (prev <= 1) {
          rotateToken();
          return 30;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [session?.status, rotateToken]);

  useEffect(() => {
    if (!sessionId || session?.status !== "ACTIVE") return;
    const refreshList = setInterval(async () => {
      const { data } = await supabase
        .from("attendance")
        .select("*")
        .eq("session_id", sessionId);
      if (data) setAttendance(data as AttendanceRow[]);
    }, 4000);
    return () => clearInterval(refreshList);
  }, [sessionId, session?.status]);

  const toggleManualAttendance = async (student: StudentRow) => {
    if (!sessionId) return;
    setUpdatingId(student.university_id);

    const existing = attendance.find(
      (a) => a.university_id === student.university_id
    );

    if (existing) {
      await supabase.from("attendance").delete().eq("id", existing.id);
    } else {
      await supabase.from("attendance").insert({
        session_id: sessionId,
        university_id: student.university_id,
        device_id: null,
        method: "MANUAL",
        is_flagged: false,
        marked_by: instructorId,
      });
    }

    const { data } = await supabase
      .from("attendance")
      .select("*")
      .eq("session_id", sessionId);
    if (data) setAttendance(data as AttendanceRow[]);
    setUpdatingId(null);
  };

  const handleCloseSession = async () => {
    if (!sessionId) return;
    setClosing(true);
    const { error } = await supabase
      .from("sessions")
      .update({ status: "CLOSED" })
      .eq("id", sessionId);
    setClosing(false);
    if (!error) {
      router.push("/dashboard");
    }
  };

  const handleExport = () => {
    if (!session) return;
    downloadAttendanceExcel({
      students,
      attendance,
      sectionName: sectionName || `section_${session.section_id}`,
      sessionDate: session.session_date,
      sessionId: session.id,
    });
  };

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-gray-50">
        <p className="font-medium text-gray-600">Loading session...</p>
      </div>
    );
  }

  const origin = typeof window !== "undefined" ? window.location.origin : "";
  const attendUrl = `${origin}/attend/${qrToken}`;
  const isActive = session?.status === "ACTIVE";

  const attendanceMap = new Map<string, AttendanceRow>();
  attendance.forEach((a) => attendanceMap.set(a.university_id, a));

  const deviceOwners = getDeviceOwnersMap(attendance);

  const filteredStudents = students.filter((st) => {
    const q = searchQuery.toLowerCase().trim();
    return (
      !q ||
      st.name.toLowerCase().includes(q) ||
      st.university_id.toLowerCase().includes(q)
    );
  });

  return (
    <main className="min-h-screen bg-gray-50 p-6">
      <div className="mx-auto max-w-3xl space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold text-gray-900">
              {sectionName || "Live Attendance Session"}
            </h1>
            <p className="text-sm text-gray-500">
              {session ? formatDateWithDay(session.session_date) : ""} ·{" "}
              {session?.start_time} – {session?.end_time}
            </p>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={handleExport}
              className="rounded-lg border border-blue-200 bg-blue-50 px-3.5 py-2 text-sm font-semibold text-blue-700 hover:bg-blue-100"
            >
              Export Excel
            </button>
            {isActive && (
              <button
                onClick={handleCloseSession}
                disabled={closing}
                className="rounded-lg bg-red-600 px-3.5 py-2 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-60"
              >
                {closing ? "Closing..." : "Close Session"}
              </button>
            )}
            <button
              onClick={() => router.push("/dashboard")}
              className="rounded-lg border border-gray-300 bg-white px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-100"
            >
              Dashboard
            </button>
          </div>
        </div>

        {isActive ? (
          <div className="flex flex-col items-center rounded-2xl border border-gray-200 bg-white p-8 shadow-sm">
            <h2 className="mb-1 text-lg font-semibold text-gray-800">
              Scan to Check In
            </h2>
            <p className="mb-5 text-xs text-gray-500">
              QR refreshes automatically in{" "}
              <span className="font-bold text-blue-600">{secondsLeft}s</span>
            </p>
            <div className="rounded-xl border border-gray-200 bg-white p-4">
              <QRCodeSVG value={attendUrl} size={240} />
            </div>
            <p className="mt-4 break-all text-center text-xs text-gray-400">
              {attendUrl}
            </p>
          </div>
        ) : (
          <div className="rounded-2xl border border-gray-200 bg-white p-5 text-center text-sm text-gray-600">
            This session is <span className="font-semibold">Closed</span>. You
            can still review or manually adjust attendance below.
          </div>
        )}

        <div className="rounded-2xl border border-gray-200 bg-white p-6 shadow-sm">
          <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="text-lg font-semibold text-gray-800">
                Enrolled Students
              </h2>
              <p className="text-xs text-gray-500">
                {attendance.length} / {students.length} Present
              </p>
            </div>
            <input
              type="text"
              placeholder="Search by name or ID..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm text-gray-900 outline-none focus:border-blue-500 sm:w-64"
            />
          </div>

          {filteredStudents.length === 0 ? (
            <p className="py-8 text-center text-sm text-gray-400">
              No students found.
            </p>
          ) : (
            <ul className="divide-y divide-gray-100">
              {filteredStudents.map((st) => {
                const record = attendanceMap.get(st.university_id);
                const isPresent = Boolean(record);
                const originalOwnerId = record?.device_id
                  ? deviceOwners.get(record.device_id)
                  : null;

                return (
                  <li
                    key={st.university_id}
                    className="flex items-center justify-between py-3 text-sm"
                  >
                    <div>
                      <p className="font-medium text-gray-900">{st.name}</p>
                      <p className="text-xs text-gray-500">
                        ID: {st.university_id}
                        {record?.is_flagged && (
                          <span className="ml-2 rounded bg-amber-100 px-1.5 py-0.5 text-[11px] font-semibold text-amber-800">
                            Duplicate Device
                            {originalOwnerId &&
                            originalOwnerId !== st.university_id
                              ? ` by ${originalOwnerId}`
                              : ""}
                          </span>
                        )}
                      </p>
                    </div>
                    <div className="flex items-center gap-3">
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${
                          isPresent
                            ? "bg-green-100 text-green-700"
                            : "bg-gray-100 text-gray-500"
                        }`}
                      >
                        {isPresent ? `Present (${record?.method})` : "Absent"}
                      </span>
                      <button
                        onClick={() => toggleManualAttendance(st)}
                        disabled={updatingId === st.university_id}
                        className="rounded-lg border border-gray-300 px-3 py-1 text-xs font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50"
                      >
                        {isPresent ? "Mark Absent" : "Mark Present"}
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </main>
  );
}