"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import * as XLSX from "xlsx";
import { supabase } from "@/lib/supabase";
import {
  SessionInfo,
  StudentRow,
  fetchAndExportSession,
  formatDateWithDay,
} from "@/lib/exportAttendance";

type Section = {
  id: number;
  name: string;
  instructor_id: string;
};

type SessionWithCount = SessionInfo & { attendance_count: number };

function generateToken(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export default function DashboardPage() {
  const router = useRouter();

  const [instructorName, setInstructorName] = useState("");
  const [instructorId, setInstructorId] = useState<string | null>(null);
  const [sections, setSections] = useState<Section[]>([]);
  const [selectedSectionId, setSelectedSectionId] = useState<number | null>(null);
  const [sessions, setSessions] = useState<SessionWithCount[]>([]);
  const [enrolledStudents, setEnrolledStudents] = useState<StudentRow[]>([]);

  const [loading, setLoading] = useState(true);
  const [sessionsLoading, setSessionsLoading] = useState(false);
  const [creating, setCreating] = useState(false);
  const [exportingId, setExportingId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const [newSectionName, setNewSectionName] = useState("");
  const [addingSection, setAddingSection] = useState(false);

  const [newStudentId, setNewStudentId] = useState("");
  const [newStudentName, setNewStudentName] = useState("");
  const [addingStudents, setAddingStudents] = useState(false);

  const [editingStudentId, setEditingStudentId] = useState<string | null>(null);
  const [editingStudentName, setEditingStudentName] = useState("");
  const [busyStudentId, setBusyStudentId] = useState<string | null>(null);

  const [startTime, setStartTime] = useState("09:00");
  const [endTime, setEndTime] = useState("10:30");

  const selectedSection = sections.find((s) => s.id === selectedSectionId) || null;
  const studentCount = enrolledStudents.length;

  const loadInitial = useCallback(async () => {
    setLoading(true);
    setError(null);

    const { data: userData } = await supabase.auth.getUser();
    if (!userData.user) {
      router.push("/login");
      return;
    }
    setInstructorId(userData.user.id);

    const { data: instructor } = await supabase
      .from("instructors")
      .select("id, name, email")
      .eq("id", userData.user.id)
      .single();
    if (instructor) setInstructorName(instructor.name);

    const { data: sectionData, error: sectionError } = await supabase
      .from("sections")
      .select("id, name, instructor_id")
      .eq("instructor_id", userData.user.id)
      .order("name", { ascending: true });

    if (sectionError) {
      setError(sectionError.message);
      setLoading(false);
      return;
    }

    const list = (sectionData || []) as Section[];
    setSections(list);
    if (list.length > 0 && !selectedSectionId) {
      setSelectedSectionId(list[0].id);
    }
    setLoading(false);
  }, [router, selectedSectionId]);

  useEffect(() => {
    loadInitial();
  }, [loadInitial]);

  const loadSessions = useCallback(async (sectionId: number) => {
    setSessionsLoading(true);
    setError(null);

    const { data: sessionData, error: sessionError } = await supabase
      .from("sessions")
      .select("*")
      .eq("section_id", sectionId)
      .order("session_date", { ascending: false })
      .order("start_time", { ascending: false });

    if (sessionError) {
      setError(sessionError.message);
      setSessionsLoading(false);
      return;
    }

    const list = (sessionData || []) as SessionInfo[];
    const ids = list.map((s) => s.id);

    const counts = new Map<number, number>();
    if (ids.length > 0) {
      const { data: attData } = await supabase
        .from("attendance")
        .select("session_id")
        .in("session_id", ids);
      (attData || []).forEach((a) => {
        counts.set(a.session_id, (counts.get(a.session_id) || 0) + 1);
      });
    }

    setSessions(list.map((s) => ({ ...s, attendance_count: counts.get(s.id) || 0 })));

    const { data: enrollData } = await supabase
      .from("enrollments")
      .select("university_id")
      .eq("section_id", sectionId);

    const studentIds = (enrollData || []).map((e) => e.university_id as string);
    if (studentIds.length > 0) {
      const { data: studentData } = await supabase
        .from("students")
        .select("university_id, name")
        .in("university_id", studentIds)
        .order("name", { ascending: true });
      setEnrolledStudents((studentData || []) as StudentRow[]);
    } else {
      setEnrolledStudents([]);
    }

    setSessionsLoading(false);
  }, []);

  useEffect(() => {
    if (selectedSectionId !== null) {
      setEditingStudentId(null);
      loadSessions(selectedSectionId);
    } else {
      setSessions([]);
      setEnrolledStudents([]);
    }
  }, [selectedSectionId, loadSessions]);

  const handleAddSection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newSectionName.trim() || !instructorId) return;
    setAddingSection(true);
    setError(null);
    setSuccessMsg(null);

    const { data, error: insertErr } = await supabase
      .from("sections")
      .insert({
        name: newSectionName.trim(),
        instructor_id: instructorId,
      })
      .select()
      .single();

    setAddingSection(false);
    if (insertErr || !data) {
      setError(insertErr?.message || "Failed to create section.");
      return;
    }

    setNewSectionName("");
    setSections((prev) => [...prev, data as Section]);
    setSelectedSectionId(data.id);
    setSuccessMsg(`Created "${data.name}" successfully.`);
  };

  const enrollStudentsBatch = async (
    rows: { university_id: string; name: string }[]
  ) => {
    if (!selectedSectionId || rows.length === 0) return;
    setAddingStudents(true);
    setError(null);
    setSuccessMsg(null);

    const { error: stErr } = await supabase
      .from("students")
      .upsert(rows, { onConflict: "university_id" });

    if (stErr) {
      setError(stErr.message);
      setAddingStudents(false);
      return;
    }

    const enrollRows = rows.map((r) => ({
      section_id: selectedSectionId,
      university_id: r.university_id,
    }));

    const { error: enrErr } = await supabase
      .from("enrollments")
      .upsert(enrollRows, { onConflict: "section_id,university_id" });

    setAddingStudents(false);
    if (enrErr) {
      setError(enrErr.message);
      return;
    }

    setSuccessMsg(`Saved ${rows.length} student(s) in ${selectedSection?.name}.`);
    loadSessions(selectedSectionId);
  };

  const handleManualAddStudent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newStudentId.trim() || !newStudentName.trim()) return;
    await enrollStudentsBatch([
      {
        university_id: newStudentId.trim(),
        name: newStudentName.trim(),
      },
    ]);
    setNewStudentId("");
    setNewStudentName("");
  };

  const handleExcelUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    try {
      const buffer = await file.arrayBuffer();
      const workbook = XLSX.read(buffer, { type: "array" });
      const sheet = workbook.Sheets[workbook.SheetNames[0]];
      const json = XLSX.utils.sheet_to_json<Record<string, any>>(sheet);

      const parsed: { university_id: string; name: string }[] = [];
      json.forEach((row) => {
        const keys = Object.keys(row);
        const idKey = keys.find((k) => /id|code|رقم|كود/i.test(k)) || keys[0];
        const nameKey = keys.find((k) => /name|student|اسم/i.test(k)) || keys[1];
        const uId = String(row[idKey] || "").trim();
        const stName = String(row[nameKey] || "").trim();
        if (uId && stName) {
          parsed.push({ university_id: uId, name: stName });
        }
      });

      if (parsed.length === 0) {
        setError("Could not find valid ID and Name columns in the file.");
        return;
      }

      await enrollStudentsBatch(parsed);
    } catch {
      setError("Failed to read Excel/CSV file.");
    } finally {
      e.target.value = "";
    }
  };

  const handleSaveStudentEdit = async (universityId: string) => {
    if (!editingStudentName.trim() || !selectedSectionId) return;
    setBusyStudentId(universityId);
    setError(null);
    setSuccessMsg(null);

    const { error: updateErr } = await supabase
      .from("students")
      .update({ name: editingStudentName.trim() })
      .eq("university_id", universityId);

    setBusyStudentId(null);
    if (updateErr) {
      setError(updateErr.message);
      return;
    }

    setEditingStudentId(null);
    setEditingStudentName("");
    setSuccessMsg("Student name updated.");
    loadSessions(selectedSectionId);
  };

  const handleRemoveStudent = async (student: StudentRow) => {
    if (!selectedSectionId) return;
    setBusyStudentId(student.university_id);
    setError(null);
    setSuccessMsg(null);

    const { error: delErr } = await supabase
      .from("enrollments")
      .delete()
      .eq("section_id", selectedSectionId)
      .eq("university_id", student.university_id);

    setBusyStudentId(null);
    if (delErr) {
      setError(delErr.message);
      return;
    }

    setSuccessMsg(`Removed ${student.name} (${student.university_id}) from section.`);
    loadSessions(selectedSectionId);
  };

  const handleCreateSession = async () => {
    if (!selectedSectionId || !instructorId) return;
    setCreating(true);
    setError(null);

    const today = new Date().toISOString().split("T")[0];
    const { data, error: insertError } = await supabase
      .from("sessions")
      .insert({
        section_id: selectedSectionId,
        session_date: today,
        start_time: startTime,
        end_time: endTime,
        qr_token: generateToken(),
        status: "ACTIVE",
      })
      .select()
      .single();

    setCreating(false);

    if (insertError || !data) {
      setError(insertError?.message || "Failed to create session.");
      return;
    }
    router.push(`/session/${data.id}`);
  };

  const handleExport = async (session: SessionWithCount) => {
    if (!selectedSection) return;
    setExportingId(session.id);
    setError(null);
    try {
      await fetchAndExportSession(session, selectedSection.name);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Export failed.");
    } finally {
      setExportingId(null);
    }
  };

  const handleLogout = async () => {
    await supabase.auth.signOut();
    router.push("/login");
  };

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-gray-50">
        <div className="flex items-center gap-3 text-gray-600">
          <div className="h-6 w-6 animate-spin rounded-full border-4 border-blue-600 border-t-transparent" />
          <span className="text-sm font-medium">Loading dashboard...</span>
        </div>
      </div>
    );
  }

  const activeSessions = sessions.filter((s) => s.status === "ACTIVE");
  const pastSessions = sessions.filter((s) => s.status !== "ACTIVE");

  return (
    <div className="min-h-screen bg-gray-50">
      <header className="border-b border-gray-200 bg-white">
        <div className="mx-auto flex max-w-7xl items-center justify-between px-4 py-4 sm:px-6">
          <div>
            <h1 className="text-xl font-bold text-gray-900">Attendance Dashboard</h1>
            <p className="text-sm text-gray-500">
              Welcome{instructorName ? `, ${instructorName}` : ""}
            </p>
          </div>
          <button
            onClick={handleLogout}
            className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-100"
          >
            Logout
          </button>
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
        {error && (
          <div className="mb-6 rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700 ring-1 ring-red-200">
            {error}
          </div>
        )}

        {successMsg && (
          <div className="mb-6 rounded-lg bg-green-50 px-4 py-3 text-sm text-green-700 ring-1 ring-green-200">
            {successMsg}
          </div>
        )}

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
          <div className="space-y-6 lg:col-span-1">
            <div className="rounded-2xl bg-white p-6 shadow-sm ring-1 ring-gray-200">
              <h2 className="mb-3 text-base font-bold text-gray-900">
                My Sections / Courses
              </h2>

              {sections.length === 0 ? (
                <p className="mb-4 text-xs text-gray-500">
                  No sections yet. Create your first section or lecture below.
                </p>
              ) : (
                <div className="mb-4 space-y-2">
                  {sections.map((section) => (
                    <button
                      key={section.id}
                      onClick={() => setSelectedSectionId(section.id)}
                      className={`w-full rounded-lg px-4 py-3 text-left text-sm font-medium transition ${
                        section.id === selectedSectionId
                          ? "bg-blue-600 text-white shadow-sm"
                          : "bg-gray-50 text-gray-700 hover:bg-gray-100"
                      }`}
                    >
                      {section.name}
                    </button>
                  ))}
                </div>
              )}

              <form onSubmit={handleAddSection} className="flex gap-2">
                <input
                  type="text"
                  placeholder="e.g. Lecture 1 or Section 4"
                  value={newSectionName}
                  onChange={(e) => setNewSectionName(e.target.value)}
                  className="flex-1 rounded-lg border border-gray-300 px-3 py-2 text-sm text-gray-900 focus:border-blue-500 focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={addingSection || !newSectionName.trim()}
                  className="rounded-lg bg-gray-900 px-3.5 py-2 text-sm font-semibold text-white hover:bg-gray-800 disabled:opacity-50"
                >
                  {addingSection ? "..." : "+ Add"}
                </button>
              </form>
            </div>

            {selectedSection && (
              <>
                <div className="rounded-2xl bg-white p-6 shadow-sm ring-1 ring-gray-200">
                  <h2 className="mb-1 text-base font-bold text-gray-900">
                    Start New Session
                  </h2>
                  <p className="mb-4 text-xs text-gray-500">
                    {selectedSection.name} · {studentCount} enrolled students
                  </p>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="mb-1 block text-xs font-medium text-gray-700">
                        Start
                      </label>
                      <input
                        type="time"
                        value={startTime}
                        onChange={(e) => setStartTime(e.target.value)}
                        className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-200"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-medium text-gray-700">
                        End
                      </label>
                      <input
                        type="time"
                        value={endTime}
                        onChange={(e) => setEndTime(e.target.value)}
                        className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-200"
                      />
                    </div>
                  </div>
                  <button
                    onClick={handleCreateSession}
                    disabled={creating}
                    className="mt-4 w-full rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    {creating ? "Creating..." : "Start Session"}
                  </button>
                </div>

                <div className="rounded-2xl bg-white p-6 shadow-sm ring-1 ring-gray-200">
                  <h2 className="mb-1 text-base font-bold text-gray-900">
                    Manage Students ({studentCount})
                  </h2>
                  <p className="mb-4 text-xs text-gray-500">
                    Add, edit, or remove students in {selectedSection.name}
                  </p>

                  <form onSubmit={handleManualAddStudent} className="space-y-2.5">
                    <input
                      type="text"
                      placeholder="University ID"
                      value={newStudentId}
                      onChange={(e) => setNewStudentId(e.target.value)}
                      className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm text-gray-900 focus:border-blue-500 focus:outline-none"
                    />
                    <input
                      type="text"
                      placeholder="Student Full Name"
                      value={newStudentName}
                      onChange={(e) => setNewStudentName(e.target.value)}
                      className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm text-gray-900 focus:border-blue-500 focus:outline-none"
                    />
                    <button
                      type="submit"
                      disabled={
                        addingStudents ||
                        !newStudentId.trim() ||
                        !newStudentName.trim()
                      }
                      className="w-full rounded-lg border border-gray-300 bg-gray-50 px-3 py-2 text-xs font-semibold text-gray-800 hover:bg-gray-100 disabled:opacity-50"
                    >
                      {addingStudents ? "Saving..." : "+ Add Single Student"}
                    </button>
                  </form>

                  <div className="mt-4 border-t border-gray-100 pt-4">
                    <label className="block cursor-pointer rounded-lg border border-dashed border-blue-300 bg-blue-50/50 px-3 py-2.5 text-center text-xs font-semibold text-blue-700 hover:bg-blue-50">
                      {addingStudents
                        ? "Importing..."
                        : "Upload Excel / CSV Roster"}
                      <input
                        type="file"
                        accept=".xlsx,.xls,.csv"
                        onChange={handleExcelUpload}
                        disabled={addingStudents}
                        className="hidden"
                      />
                    </label>
                    <p className="mt-1.5 text-center text-[11px] text-gray-400">
                      Columns: University ID & Student Name
                    </p>
                  </div>

                  {enrolledStudents.length > 0 && (
                    <div className="mt-5 border-t border-gray-100 pt-4">
                      <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-gray-500">
                        Enrolled Roster
                      </h3>
                      <ul className="max-h-64 divide-y divide-gray-100 overflow-y-auto">
                        {enrolledStudents.map((st) => {
                          const isEditing = editingStudentId === st.university_id;
                          const isBusy = busyStudentId === st.university_id;

                          return (
                            <li
                              key={st.university_id}
                              className="flex items-center justify-between gap-2 py-2.5 text-xs"
                            >
                              {isEditing ? (
                                <div className="flex flex-1 items-center gap-1.5">
                                  <input
                                    type="text"
                                    value={editingStudentName}
                                    onChange={(e) =>
                                      setEditingStudentName(e.target.value)
                                    }
                                    className="w-full rounded border border-blue-400 px-2 py-1 text-xs text-gray-900 focus:outline-none"
                                  />
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() =>
                                      handleSaveStudentEdit(st.university_id)
                                    }
                                    className="rounded bg-blue-600 px-2 py-1 font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
                                  >
                                    Save
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setEditingStudentId(null)}
                                    className="rounded border border-gray-300 px-2 py-1 text-gray-600 hover:bg-gray-100"
                                  >
                                    Cancel
                                  </button>
                                </div>
                              ) : (
                                <>
                                  <div className="min-w-0 flex-1">
                                    <p className="truncate font-medium text-gray-900">
                                      {st.name}
                                    </p>
                                    <p className="text-[11px] text-gray-500">
                                      ID: {st.university_id}
                                    </p>
                                  </div>
                                  <div className="flex shrink-0 items-center gap-1.5">
                                    <button
                                      type="button"
                                      disabled={isBusy}
                                      onClick={() => {
                                        setEditingStudentId(st.university_id);
                                        setEditingStudentName(st.name);
                                      }}
                                      className="rounded border border-gray-300 px-2 py-1 text-[11px] font-medium text-gray-700 hover:bg-gray-100 disabled:opacity-50"
                                    >
                                      Edit
                                    </button>
                                    <button
                                      type="button"
                                      disabled={isBusy}
                                      onClick={() => handleRemoveStudent(st)}
                                      className="rounded border border-red-200 bg-red-50 px-2 py-1 text-[11px] font-medium text-red-600 hover:bg-red-100 disabled:opacity-50"
                                    >
                                      Remove
                                    </button>
                                  </div>
                                </>
                              )}
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                  )}
                </div>
              </>
            )}
          </div>

          <div className="space-y-6 lg:col-span-2">
            {!selectedSection ? (
              <div className="rounded-2xl bg-white p-10 text-center shadow-sm ring-1 ring-gray-200">
                <p className="text-sm text-gray-600">
                  Create or select a section on the left to manage sessions and students.
                </p>
              </div>
            ) : (
              <>
                {activeSessions.length > 0 && (
                  <div className="rounded-2xl bg-white shadow-sm ring-1 ring-blue-200">
                    <div className="border-b border-gray-200 px-6 py-4">
                      <h2 className="text-base font-bold text-gray-900">
                        Active Sessions
                      </h2>
                    </div>
                    <ul className="divide-y divide-gray-100">
                      {activeSessions.map((s) => (
                        <li
                          key={s.id}
                          className="flex flex-wrap items-center justify-between gap-3 px-6 py-4"
                        >
                          <div>
                            <p className="text-sm font-semibold text-gray-900">
                              {formatDateWithDay(s.session_date)} · {s.start_time}{" "}
                              – {s.end_time}
                            </p>
                            <p className="text-xs text-gray-500">
                              {s.attendance_count} / {studentCount} present
                            </p>
                          </div>
                          <Link
                            href={`/session/${s.id}`}
                            className="rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700"
                          >
                            Open Live Session
                          </Link>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                <div className="rounded-2xl bg-white shadow-sm ring-1 ring-gray-200">
                  <div className="flex items-center justify-between border-b border-gray-200 px-6 py-4">
                    <h2 className="text-base font-bold text-gray-900">
                      Session History ({pastSessions.length})
                    </h2>
                    <button
                      onClick={() =>
                        selectedSectionId && loadSessions(selectedSectionId)
                      }
                      className="rounded-lg border border-gray-300 px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-100"
                    >
                      Refresh
                    </button>
                  </div>

                  {sessionsLoading ? (
                    <div className="flex items-center justify-center gap-3 px-6 py-12 text-gray-500">
                      <div className="h-5 w-5 animate-spin rounded-full border-4 border-blue-600 border-t-transparent" />
                      <span className="text-sm">Loading sessions...</span>
                    </div>
                  ) : pastSessions.length === 0 ? (
                    <p className="px-6 py-12 text-center text-sm text-gray-500">
                      No previous sessions for this section.
                    </p>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="min-w-full divide-y divide-gray-200 text-sm">
                        <thead className="bg-gray-50">
                          <tr>
                            <th className="px-6 py-3 text-left text-xs font-semibold uppercase tracking-wide text-gray-500">
                              Date
                            </th>
                            <th className="px-6 py-3 text-left text-xs font-semibold uppercase tracking-wide text-gray-500">
                              Time
                            </th>
                            <th className="px-6 py-3 text-left text-xs font-semibold uppercase tracking-wide text-gray-500">
                              Attendance
                            </th>
                            <th className="px-6 py-3 text-left text-xs font-semibold uppercase tracking-wide text-gray-500">
                              Status
                            </th>
                            <th className="px-6 py-3 text-right text-xs font-semibold uppercase tracking-wide text-gray-500">
                              Actions
                            </th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-gray-100 bg-white">
                          {pastSessions.map((s) => {
                            const pct =
                              studentCount > 0
                                ? Math.round(
                                    (s.attendance_count / studentCount) * 100
                                  )
                                : 0;
                            return (
                              <tr key={s.id} className="hover:bg-gray-50">
                                <td className="px-6 py-4 font-medium text-gray-900">
                                  {formatDateWithDay(s.session_date)}
                                </td>
                                <td className="px-6 py-4 text-gray-600">
                                  {s.start_time} – {s.end_time}
                                </td>
                                <td className="px-6 py-4">
                                  <div className="flex items-center gap-3">
                                    <span className="text-gray-700">
                                      {s.attendance_count} / {studentCount}
                                    </span>
                                    <div className="h-2 w-20 overflow-hidden rounded-full bg-gray-200">
                                      <div
                                        className="h-full rounded-full bg-blue-600"
                                        style={{ width: `${pct}%` }}
                                      />
                                    </div>
                                    <span className="text-xs text-gray-500">
                                      {pct}%
                                    </span>
                                  </div>
                                </td>
                                <td className="px-6 py-4">
                                  <span className="rounded-full bg-gray-200 px-2.5 py-1 text-xs font-semibold text-gray-700">
                                    Closed
                                  </span>
                                </td>
                                <td className="px-6 py-4">
                                  <div className="flex justify-end gap-2">
                                    <Link
                                      href={`/session/${s.id}`}
                                      className="rounded-lg border border-blue-200 bg-blue-50 px-3 py-1.5 text-xs font-semibold text-blue-700 hover:bg-blue-100"
                                    >
                                      Open
                                    </Link>
                                    <button
                                      onClick={() => handleExport(s)}
                                      disabled={exportingId === s.id}
                                      className="rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-60"
                                    >
                                      {exportingId === s.id
                                        ? "Exporting..."
                                        : "Export Excel"}
                                    </button>
                                  </div>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      </main>
    </div>
  );
}