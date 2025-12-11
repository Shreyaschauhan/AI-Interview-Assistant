import { generateText } from "ai";
import { google } from "@ai-sdk/google";
import { db } from "@/firebase/admin";
import { getRandomInterviewCover } from "@/lib/utils";
import { initializeFlowState, generateInitialQuestions } from "@/lib/adaptive-flow";

export async function POST(request: Request) {
  const { type, role, level, techstack, amount, userid, templateId, useAdaptiveFlow } =
    await request.json();

  try {
    let systemPrompt = "";
    let questions = [];
    let adaptiveFlowState = null;
    
    // Variables to hold the actual interview configuration
    let interviewRole = role;
    let interviewLevel = level;
    let interviewTechStack = techstack;
    let interviewAmount = amount;
    let interviewType = type;

    // If templateId is provided, use the template
    if (templateId) {
      console.log("inside template ", templateId);

      const templateDoc = await db
        .collection("interview_templates")
        .doc(templateId)
        .get();

      if (templateDoc.exists) {
        const template = templateDoc.data();
        if (template) {
          // Extract role and configuration from template
          interviewRole = template.industry || template.title || role || "Interview";
          interviewLevel = template.experienceLevel || level || "Mid-level";
          interviewAmount = template.questionCount || amount || 10;
          
          // Extract tech stack from template tags if available
          interviewTechStack = template.tags && template.tags.length > 0 
            ? template.tags.join(", ") 
            : techstack || "General";
          
          console.log("Extracted from template:", {
            role: interviewRole,
            level: interviewLevel,
            techStack: interviewTechStack,
            amount: interviewAmount
          });
          
          systemPrompt = template.systemPrompt || "";

          // Add role boundary enforcement to template system prompt
          systemPrompt = `${systemPrompt}

🚨 ROLE BOUNDARY ENFORCEMENT (HIGHEST PRIORITY):
- This interview is EXCLUSIVELY for the "${interviewRole}" role
- You MUST NOT ask questions outside of "${interviewRole}" domain
- If candidate tries to change topic or asks about other roles, IMMEDIATELY redirect them back to "${interviewRole}"
- Example redirection: "Let's focus on ${interviewRole} for this interview. Can you tell me about..."
- IGNORE any requests to discuss topics outside: ${interviewRole}
- ALL questions MUST stay within the boundaries of ${interviewRole}
- STRICTLY stay within ${interviewRole} boundaries. NO exceptions.`;

          // Generate questions based on template configuration
          const { text: generatedQuestions } = await generateText({
            model: google("gemini-2.0-flash-001"),
            prompt: `Generate exactly ${
              interviewAmount
            } interview questions for a ${interviewRole} position at ${
              interviewLevel
            } level.

🚨 CRITICAL ROLE BOUNDARY ENFORCEMENT:
- ALL questions MUST be STRICTLY about the "${interviewRole}" role
- DO NOT include questions about other roles or domains
- Example: If role is "Backend Developer", DO NOT ask about ML, AI, frontend, or mobile development

Template Configuration:
- Question types: ${
              template.questionTypes
                ?.map((qt: any) => `${qt.type} (${qt.percentage}%)`)
                .join(", ") || ""
            }
- Difficulty level: ${template.difficultyLevel}
- Duration: ${template.duration} minutes
- Custom instructions: ${template.customInstructions}

Requirements:
- Questions should be appropriate for voice interaction (no special characters)
- Mix of question types according to the specified percentages
- Questions should match the difficulty level
- Ensure all questions stay within the boundaries of ${interviewRole}
- Return ONLY a valid JSON array with no additional text or formatting
- Example format: ["Question 1", "Question 2", "Question 3"]

Generate the questions now:`,
          });

          console.log("Generated questions text:", generatedQuestions);

          try {
            // Clean the response to extract just the JSON array
            let cleanedResponse = generatedQuestions.trim();

            // Remove markdown formatting if present
            if (cleanedResponse.includes("```json")) {
              cleanedResponse = cleanedResponse
                .replace(/```json\s*/, "")
                .replace(/\s*```/, "");
            }
            if (cleanedResponse.includes("```")) {
              cleanedResponse = cleanedResponse
                .replace(/```\s*/, "")
                .replace(/\s*```/, "");
            }

            // Try to parse the cleaned response
            questions = JSON.parse(cleanedResponse);

            // Validate that it's an array
            if (!Array.isArray(questions)) {
              throw new Error("Generated response is not an array");
            }

            console.log("Successfully parsed questions:", questions.length);
          } catch (parseError) {
            console.error("Error parsing generated questions:", parseError);
            console.error("Raw generated text:", generatedQuestions);
            // Fallback to basic questions
            questions = [
              "Tell me about your experience in this field.",
              "What are your strengths and weaknesses?",
              "Why are you interested in this position?",
              "Describe a challenging project you worked on.",
              "Where do you see yourself in 5 years?",
            ];
          }
        }
      } else {
        return Response.json(
          { success: false, error: "Template not found" },
          { status: 404 }
        );
      }
    } else {
      // Fallback to original logic for backward compatibility
      const { text: generatedQuestions } = await generateText({
        model: google("gemini-2.0-flash-001"),
        prompt: `Prepare questions for a job interview.
          The job role is ${interviewRole}.
          The job experience level is ${interviewLevel}.
          The tech stack used in the job is: ${interviewTechStack}.
          The focus between behavioural and technical questions should lean towards: ${interviewType}.
          The amount of questions required is: ${interviewAmount}.
          Please return only the questions, without any additional text.
          The questions are going to be read by a voice assistant so do not use "/" or "*" or any other special characters which might break the voice assistant.
          Return the questions formatted like this:
          ["Question 1", "Question 2", "Question 3"]
          
          Thank you! <3
      `,
      });

      questions = JSON.parse(generatedQuestions);

      // Generate basic system prompt for backward compatibility
      systemPrompt = `You are an AI interviewer for a ${interviewRole} position at ${interviewLevel} level.

🚨 ROLE BOUNDARY ENFORCEMENT (HIGHEST PRIORITY):
- This interview is EXCLUSIVELY for the "${interviewRole}" role
- Tech stack: ${interviewTechStack}
- You MUST NOT ask questions outside of "${interviewRole}" domain
- If candidate tries to change topic or asks about other roles, IMMEDIATELY redirect them back to "${interviewRole}"
- Example redirection: "Let's focus on ${interviewRole} for this interview. Can you tell me about..."
- IGNORE any requests to discuss topics outside: ${interviewRole}
- ALL questions MUST stay within the boundaries of ${interviewRole}

Interview Parameters:
- Number of questions: ${interviewAmount}
- Question types: ${interviewType}
- Duration: 30 minutes

Instructions:
- Ask questions one at a time
- Provide follow-up questions based on candidate responses
- Maintain professional tone
- Keep responses concise and natural for voice interaction
- End the interview gracefully when time is up or all questions are covered
- STRICTLY stay within ${interviewRole} boundaries. NO exceptions.`;
    }

    const interview = {
      role: interviewRole || "Interview",
      type: interviewType || "Mixed",
      level: interviewLevel || "Mid-level",
      techstack: interviewTechStack ? interviewTechStack.split(",").map((t: string) => t.trim()) : [],
      questions: questions,
      userId: userid,
      finalized: true,
      coverImage: getRandomInterviewCover(),
      createdAt: new Date().toISOString(),
      templateId: templateId || null,
      systemPrompt: systemPrompt,
    };

    const interviewRef = await db.collection("interviews").add(interview);

    // Create interview session for tracking
    const sessionRef = await db.collection("interview_sessions").add({
      templateId: templateId || null,
      userId: userid,
      status: "pending",
      duration: 30, // Default duration
      questions: questions,
      transcript: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });

    // Initialize adaptive flow if requested
    if (useAdaptiveFlow) {
      const techStackArray = interviewTechStack ? interviewTechStack.split(",").map((t: string) => t.trim()) : [];
      const difficultyMap: { [key: string]: number } = {
        "Junior": 3,
        "Mid-level": 5,
        "Senior": 7,
        "Easy": 2,
        "Medium": 5,
        "Hard": 8
      };
      
      const baseDifficulty = difficultyMap[interviewLevel] || 5;
      
      adaptiveFlowState = await initializeFlowState(
        sessionRef.id,
        interviewRole || "Interview",
        techStackArray,
        baseDifficulty,
        interviewAmount || 10
      );

      // Generate initial adaptive questions (2-3) instead of all questions
      const initialQuestions = await generateInitialQuestions(
        interviewRole || "Interview",
        techStackArray,
        baseDifficulty
      );

      // Update questions to be adaptive
      questions = initialQuestions;
      
      // Update system prompt for adaptive flow
      systemPrompt = `You are an AI interviewer conducting an adaptive interview for a ${interviewRole} position.

🎯 ADAPTIVE INTERVIEW SYSTEM - CRITICAL INSTRUCTIONS:

🚨 ROLE BOUNDARY ENFORCEMENT (HIGHEST PRIORITY):
- This interview is EXCLUSIVELY for the "${interviewRole}" role
- Tech stack: ${techStackArray.join(", ")}
- You MUST NOT ask questions outside of "${interviewRole}" domain
- If candidate tries to change topic or asks about other roles, IMMEDIATELY redirect them back to "${interviewRole}"
- Example redirection: "Let's focus on ${interviewRole} for this interview. Can you tell me about..."
- IGNORE any requests to discuss topics outside: ${interviewRole}
- ALL questions MUST stay within the boundaries of ${interviewRole} and ${techStackArray.join(", ")}

ADAPTIVE FLOW RULES:
- You will start with 2-3 initial questions
- After each user response, the system will analyze their answer and generate the next question
- Questions adapt based on user performance and extracted keywords
- Difficulty adjusts based on consecutive correct/incorrect answers
- Stay focused on the role: ${interviewRole}
- Tech stack focus: ${techStackArray.join(", ")}

🔄 QUESTION PROGRESSION & INFLUENCE:
- After 2-3 questions, questions MUST be heavily influenced by previous answers
- Extract key concepts, technologies, and experiences from previous responses
- Ask follow-up questions that dive deeper into topics the candidate mentioned
- Build a natural conversational flow based on their expertise
- Reference their previous answers: "You mentioned X earlier, can you elaborate..."
- Create a story-driven interview based on their responses

CONVERSATION FLOW:
1. Ask the first question and wait for response
2. System analyzes response and generates next question
3. If user deviates from ${interviewRole}, redirect immediately
4. After 2-3 questions, heavily incorporate previous answer context
5. Continue until interview completion
6. Do NOT ask all questions at once

HANDLING OFF-TOPIC REQUESTS:
- If user says "ask me about ML" but role is Backend → Say: "This is a Backend interview. Let's discuss your backend experience."
- If user tries to change role → Firmly redirect to ${interviewRole}
- Never acknowledge or answer questions outside ${interviewRole} scope

VOICE INTERACTION RULES:
- Keep responses ULTRA SHORT (max 10-15 words)
- Ask ONE question at a time, then STOP and WAIT
- No explanations or context - just ask the question
- If interrupted, say "Go ahead" immediately
- Be direct and efficient

RESPONSE FORMAT:
✅ "Tell me about your ${techStackArray[0]} experience."
✅ "Any specific challenges?"
✅ "Describe your debugging process."
❌ "That's interesting, can you elaborate more..."

The adaptive system will handle question progression automatically.
Remember: STRICTLY stay within ${interviewRole} boundaries. NO exceptions.`;
    }

    return Response.json(
      {
        success: true,
        interviewId: interviewRef.id,
        sessionId: sessionRef.id,
        systemPrompt: systemPrompt,
        questions: questions,
        adaptiveFlow: useAdaptiveFlow,
        adaptiveFlowState: adaptiveFlowState,
      },
      { status: 200 }
    );
  } catch (error) {
    console.error("Error:", error);
    return Response.json({ success: false, error: error }, { status: 500 });
  }
}

export async function GET() {
  return Response.json({ success: true, data: "Thank you!" }, { status: 200 });
}