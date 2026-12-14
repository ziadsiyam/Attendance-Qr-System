import * as XLSX from "xlsx";
import { supabase } from "@/lib/supabase";

export type StudentRow = {
  university_id: string;
  name: string;
};

export type AttendanceRow = {
  id: number;
  session_id: number;
  university_id: string;
  timestamp: string;
  device_id: string | null;
  method: string;
  is_flagged: boolean;
  marked_by: string | null;
};

export type SessionInfo = {
  id: number;
  section_id: number;
  session_date: string;
  start_time: string;
  end_time: string;
  qr_token: string;
  status: string;
};

export function formatDateWithDay(dateStr: string): string {
  if (!dateStr) return "";
  const [y, m, d] = dateStr.split("-").map(Number);
  if (!y || !m || !d) return dateStr;
  const date = new Date(y, m - 1, d);
  const dayName = date.toLocaleDateString("en-US", { weekday: "long" });
  return `${dayName}, ${dateStr}`;
}

export function getDeviceOwnersMap(
  attendance: AttendanceRow[]
): Map<string, string> {
  const sorted = [...attendance].sort(
    (a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime()
  );
  const owners = new Map<string, string>();
  sorted.forEach((a) => {
    if (a.device_id && !owners.has(a.device_id)) {
      owners.set(a.device_id, a.university_id);
    }
  });
  return owners;
}

export function downloadAttendanceExcel(params: {
  students: StudentRow[];
  attendance: AttendanceRow[];
  sectionName: string;
  sessionDate: string;
  sessionId: number;
}) {
  const { students, attendance, sectionName, sessionDate, sessionId } = params;

  const attendanceMap = new Map<string, AttendanceRow>();
  attendance.forEach((a) => attendanceMap.set(a.university_id, a));

  const deviceOwners = getDeviceOwnersMap(attendance);

  const formatFlagLabel = (record?: AttendanceRow) => {
    if (!record || !record.is_flagged) return record ? "No" : "";
    const originalId = record.device_id
      ? deviceOwners.get(record.device_id)
      : null;
    return originalId && originalId !== record.university_id
      ? `Yes (by ${originalId})`
      : "Yes";
  };

  const rows: Record<string, string>[] = students.map((s) => {
    const record = attendanceMap.get(s.university_id);
    return {
      "University ID": s.university_id,
      "Student Name": s.name,
      Status: record ? "Present" : "Absent",
      "Check-in Time": record
        ? new Date(record.timestamp).toLocaleString("en-GB")
        : "",
      Method: record ? record.method : "",
      Flagged: formatFlagLabel(record),
    };
  });

  attendance.forEach((a) => {
    const enrolled = students.some((s) => s.university_id === a.university_id);
    if (!enrolled) {
      rows.push({
        "University ID": a.university_id,
        "Student Name": "(Not enrolled)",
        Status: "Present",
        "Check-in Time": new Date(a.timestamp).toLocaleString("en-GB"),
        Method: a.method,
        Flagged: formatFlagLabel(a),
      });
    }
  });

  const worksheet = XLSX.utils.json_to_sheet(rows);
  worksheet["!cols"] = [
    { wch: 18 },
    { wch: 32 },
    { wch: 12 },
    { wch: 24 },
    { wch: 12 },
    { wch: 22 },
  ];

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, "Attendance");

  const safeSection = sectionName.replace(/[^a-zA-Z0-9\u0600-\u06FF_-]+/g, "_");
  XLSX.writeFile(
    workbook,
    `attendance_${safeSection}_${sessionDate}_session${sessionId}.xlsx`
  );
}

export async function fetchAndExportSession(
  session: SessionInfo,
  sectionName: string
) {
  const { data: enrollData, error: enrollError } = await supabase
    .from("enrollments")
    .select("university_id")
    .eq("section_id", session.section_id);
  if (enrollError) throw enrollError;

  const ids = (enrollData || []).map((e) => e.university_id as string);

  let students: StudentRow[] = [];
  if (ids.length > 0) {
    const { data: studentData, error: studentError } = await supabase
      .from("students")
      .select("university_id, name")
      .in("university_id", ids)
      .order("name", { ascending: true });
    if (studentError) throw studentError;
    students = (studentData || []) as StudentRow[];
  }

  const { data: attData, error: attError } = await supabase
    .from("attendance")
    .select("*")
    .eq("session_id", session.id);
  if (attError) throw attError;

  downloadAttendanceExcel({
    students,
    attendance: (attData || []) as AttendanceRow[],
    sectionName,
    sessionDate: session.session_date,
    sessionId: session.id,
  });
}