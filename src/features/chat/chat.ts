import { OpenAI, AzureOpenAI } from 'openai';
import { AppEnvironmentDependencies } from '../../config/environment.types.js';

export class Chat {
  private openai: OpenAI | AzureOpenAI;
  constructor(apikey: string, private readonly env: AppEnvironmentDependencies) {

    this.openai = new OpenAI({
        apiKey: apikey,
        baseURL: this.env.config.BASE_URL,
      });
  }

  private generatePrompt = (patch: string) => {
    const answerLanguage = this.env.config.LANGUAGE
        ? `Answer me in ${this.env.config.LANGUAGE},`
        : '';

    const userPrompt = this.env.config.PROMPT || 'Please review the following code patch. Focus on potential bugs, risks, and improvement suggestions.';

    const jsonFormatRequirement = '\nProvide your feedback in a strict JSON format with the following structure:\n' +
        '{\n' +
        '  "lgtm": boolean, // true if the code looks good to merge, false if there are concerns\n' +
        '  "review_comment": string // Your detailed review comments. You can use markdown syntax in this string, but the overall response must be a valid JSON\n' +
        '}\n' +
        'Ensure your response is a valid JSON object.\n';

    return `${userPrompt}${jsonFormatRequirement} ${answerLanguage}:
    ${patch}
    `;
  };

  public codeReview = async (patch: string): Promise<{ lgtm: boolean, review_comment: string }> => {
    if (!patch) {
      return {
        lgtm: true,
        review_comment: ""
      };
    }

    console.time('code-review cost');
    const prompt = this.generatePrompt(patch);

    const res = await this.openai.chat.completions.create({
      messages: [
        {
          role: 'user',
          content: prompt,
        },
      ],
      model: this.env.config.MODEL || 'sonar-pro',
      // temperature: +(process.env.temperature || 0) || 1,
      // top_p: +(process.env.top_p || 0) || 1,
      // max_tokens: process.env.max_tokens ? +process.env.max_tokens : undefined,
      response_format: {
        type: "json_object"
      },
    });

    console.timeEnd('code-review cost');

    if (res.choices.length) {
      try {
        const json = JSON.parse(res.choices[0].message.content || "");
        return json
      } catch (e) {
        return {
          lgtm: false,
          review_comment: res.choices[0].message.content || ""
        }
      }
    }

    return {
      lgtm: true,
      review_comment: ""
    }
  };
}
